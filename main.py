from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
import sqlite3
from datetime import datetime
from typing import Optional
import httpx
from html import escape
import os
from dotenv import load_dotenv

load_dotenv()
BOT_TOKEN = os.getenv("BOT_TOKEN")
ADMIN_ID = int(os.getenv("ADMIN_ID", "672475557"))

app = FastAPI()

app.mount("/static", StaticFiles(directory="static"), name="static")


def init_db():
    conn = sqlite3.connect("roommate.db")
    cur = conn.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS users (
            user_id INTEGER PRIMARY KEY,
            username TEXT,
            name TEXT,
            gender TEXT,
            dorm TEXT,
            floor TEXT,
            sleep_mode TEXT,
            schedule TEXT,
            lifestyle TEXT,
            campus TEXT,
            description TEXT,
            status TEXT DEFAULT 'pending',
            created_at TEXT,
            study_direction TEXT,
            study_year TEXT
        )
    """)

    # Добавляем новые поля в уже существующую базу, не удаляя анкеты.
    cur.execute("PRAGMA table_info(users)")
    existing_columns = {row[1] for row in cur.fetchall()}
    if "study_direction" not in existing_columns:
        cur.execute("ALTER TABLE users ADD COLUMN study_direction TEXT")
    if "study_year" not in existing_columns:
        cur.execute("ALTER TABLE users ADD COLUMN study_year TEXT")

    cur.execute("""
        CREATE TABLE IF NOT EXISTS likes (
            user_id INTEGER NOT NULL,
            liked_user_id INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (user_id, liked_user_id)
        )
    """)

    conn.commit()
    conn.close()


init_db()


class Profile(BaseModel):
    user_id: int
    username: Optional[str] = None
    name: str
    gender: str
    dorm: str
    floor: str
    sleep_mode: str
    schedule: str
    lifestyle: str
    campus: str
    description: str
    study_direction: Optional[str] = None
    study_year: Optional[str] = None


class LikeRequest(BaseModel):
    user_id: int
    liked_user_id: int


def calculate_compatibility(profile, candidate):
    # Сравниваем заполненные ответы; пол уже совпадает благодаря фильтру поиска.
    fields = [4, 5, 6, 7, 8, 9, 13, 14]
    compared = 0
    matched = 0

    for index in fields:
        first_value = str(profile[index] or "").strip().casefold()
        second_value = str(candidate[index] or "").strip().casefold()

        if not first_value or not second_value:
            continue

        compared += 1
        if first_value == second_value:
            matched += 1

    if compared == 0:
        return 0

    return round(matched / compared * 100)


@app.get("/")
async def root():
    return FileResponse("static/index.html")


@app.post("/api/profile")
async def save_profile(profile: Profile):
    if not BOT_TOKEN:
        raise HTTPException(
            status_code=503,
            detail="Задай BOT_TOKEN в локальном .env-файле"
        )

    conn = sqlite3.connect("roommate.db")
    cur = conn.cursor()
    cur.execute("""
        INSERT OR REPLACE INTO users
        (user_id, username, name, gender, dorm, floor, sleep_mode,
         schedule, lifestyle, campus, description, status, created_at,
         study_direction, study_year)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
    """, (
        profile.user_id, profile.username, profile.name, profile.gender,
        profile.dorm, profile.floor, profile.sleep_mode, profile.schedule,
        profile.lifestyle, profile.campus, profile.description,
        datetime.now().isoformat(), profile.study_direction, profile.study_year
    ))
    conn.commit()
    conn.close()

    await send_to_admin(profile)
    return {
        "ok": True,
        "message": "Анкета сохранена и отправлена на модерацию"
    }


@app.get("/api/profile/{user_id}")
async def get_profile(user_id: int):
    conn = sqlite3.connect("roommate.db")
    cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE user_id = ?", (user_id,))
    row = cur.fetchone()
    conn.close()

    if not row:
        return {"exists": False}

    return {
        "exists": True,
        "user_id": row[0],
        "username": row[1],
        "name": row[2],
        "gender": row[3],
        "dorm": row[4],
        "floor": row[5],
        "sleep_mode": row[6],
        "schedule": row[7],
        "lifestyle": row[8],
        "campus": row[9],
        "description": row[10],
        "status": row[11],
        "study_direction": row[13],
        "study_year": row[14]
    }


@app.get("/api/candidates/{user_id}")
async def get_candidates(user_id: int):
    conn = sqlite3.connect("roommate.db")
    cur = conn.cursor()

    cur.execute("SELECT * FROM users WHERE user_id = ?", (user_id,))
    row = cur.fetchone()

    if not row:
        conn.close()
        return []

    my_profile = row
    my_gender = my_profile[3]

    cur.execute("""
        SELECT * FROM users
        WHERE status = 'approved'
          AND gender = ?
          AND user_id != ?
          AND NOT EXISTS (
              SELECT 1 FROM likes
              WHERE likes.user_id = ? AND likes.liked_user_id = users.user_id
          )
        ORDER BY created_at DESC
    """, (my_gender, user_id, user_id))

    rows = cur.fetchall()
    conn.close()

    result = []
    for row in rows:
        result.append({
            "user_id": row[0],
            "username": row[1],
            "name": row[2],
            "gender": row[3],
            "dorm": row[4],
            "floor": row[5],
            "sleep_mode": row[6],
            "schedule": row[7],
            "lifestyle": row[8],
            "campus": row[9],
            "description": row[10],
            "study_direction": row[13],
            "study_year": row[14],
            "compatibility": calculate_compatibility(my_profile, row)
        })

    return result


@app.post("/api/likes")
async def like_profile(like: LikeRequest):
    if like.user_id == like.liked_user_id:
        raise HTTPException(
            status_code=400,
            detail="Нельзя поставить лайк своей анкете"
        )

    conn = sqlite3.connect("roommate.db")
    cur = conn.cursor()

    cur.execute("SELECT user_id FROM users WHERE user_id = ?", (like.user_id,))
    if not cur.fetchone():
        conn.close()
        raise HTTPException(
            status_code=404,
            detail="Анкета пользователя не найдена"
        )

    cur.execute(
        "SELECT user_id FROM users WHERE user_id = ? AND status = 'approved'",
        (like.liked_user_id,)
    )
    if not cur.fetchone():
        conn.close()
        raise HTTPException(status_code=404, detail="Анкета не найдена")

    cur.execute(
        "INSERT OR IGNORE INTO likes (user_id, liked_user_id, created_at) "
        "VALUES (?, ?, ?)",
        (like.user_id, like.liked_user_id, datetime.now().isoformat())
    )
    conn.commit()
    conn.close()

    return {"ok": True}


@app.get("/api/chats/{user_id}")
async def get_chats(user_id: int):
    conn = sqlite3.connect("roommate.db")
    cur = conn.cursor()
    cur.execute("""
        SELECT users.* FROM likes
        JOIN users ON users.user_id = likes.liked_user_id
        WHERE likes.user_id = ? AND users.status = 'approved'
        ORDER BY likes.created_at DESC
    """, (user_id,))
    rows = cur.fetchall()
    conn.close()

    return [{
        "user_id": row[0],
        "username": row[1],
        "name": row[2],
        "gender": row[3],
        "dorm": row[4],
        "floor": row[5],
        "sleep_mode": row[6],
        "schedule": row[7],
        "lifestyle": row[8],
        "campus": row[9],
        "description": row[10],
        "study_direction": row[13],
        "study_year": row[14]
    } for row in rows]


@app.get("/api/admin/approved")
async def get_approved():
    conn = sqlite3.connect("roommate.db")
    cur = conn.cursor()
    cur.execute(
        "SELECT * FROM users WHERE status = 'approved' ORDER BY created_at DESC"
    )
    rows = cur.fetchall()
    conn.close()

    result = []
    for row in rows:
        result.append({
            "user_id": row[0],
            "username": row[1],
            "name": row[2],
            "gender": row[3],
            "dorm": row[4],
            "floor": row[5],
            "sleep_mode": row[6],
            "schedule": row[7],
            "lifestyle": row[8],
            "campus": row[9],
            "description": row[10],
            "created_at": row[12],
            "study_direction": row[13],
            "study_year": row[14]
        })

    return result


@app.delete("/api/admin/delete/{user_id}")
async def delete_user(user_id: int):
    conn = sqlite3.connect("roommate.db")
    cur = conn.cursor()
    cur.execute("DELETE FROM users WHERE user_id = ?", (user_id,))
    conn.commit()
    conn.close()

    return {"ok": True}


async def send_to_admin(profile: Profile):
    text = (
        f"🆕 <b>Новая анкета на модерацию</b>\n\n"
        f"👤 {profile.name}\n"
        f"{'👨' if profile.gender == 'Парень' else '👩'} {profile.gender}\n"
        f"🏠 {profile.dorm}, {profile.floor} этаж\n"
        f"{'🦉' if profile.sleep_mode == 'Сова' else '🐓'} {profile.sleep_mode}\n"
        f"📅 {profile.schedule}\n"
        f"{'🎉' if 'компании' in profile.lifestyle else '🔇'} {profile.lifestyle}\n"
        f"📍 {profile.campus}\n\n"
        f"🎓 Направление: "
        f"{escape(profile.study_direction or 'Не указано')}\n"
        f"📚 Курс: {escape(profile.study_year or 'Не указан')}\n\n"
        f"<i>«{profile.description}»</i>\n\n"
        f"ID: <code>{profile.user_id}</code>"
    )

    keyboard = {
        "inline_keyboard": [[
            {
                "text": "✅ Одобрить",
                "callback_data": f"approve_{profile.user_id}"
            },
            {
                "text": "❌ Отклонить",
                "callback_data": f"reject_{profile.user_id}"
            }
        ]]
    }

    async with httpx.AsyncClient() as client:
        await client.post(
            f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
            json={
                "chat_id": ADMIN_ID,
                "text": text,
                "parse_mode": "HTML",
                "reply_markup": keyboard
            }
        )