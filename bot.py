# bot.py
import asyncio
import os
import sqlite3
from dotenv import load_dotenv
from telegram import Update, WebAppInfo, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import Application, CommandHandler, CallbackQueryHandler, ContextTypes

load_dotenv()
BOT_TOKEN = os.getenv("BOT_TOKEN")
WEBAPP_URL = os.getenv("WEBAPP_URL")
ADMIN_ID = int(os.getenv("ADMIN_ID", "672475557"))

async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    keyboard = InlineKeyboardMarkup([[
        InlineKeyboardButton(
            text="Открыть приложение",
            web_app=WebAppInfo(url=WEBAPP_URL)
        )
    ]])
    await update.message.reply_text(
        "Привет! 👋\nЭто приложение для поиска сожителя в общагах МАИ.\n\n"
        "Нажми кнопку ниже, чтобы открыть:",
        reply_markup=keyboard
    )

async def moderation_callback(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()

    action, user_id = query.data.split("_")
    user_id = int(user_id)

    # Меняем статус в базе
    conn = sqlite3.connect("roommate.db")
    cur = conn.cursor()
    new_status = "approved" if action == "approve" else "rejected"
    cur.execute("UPDATE users SET status = ? WHERE user_id = ?", (new_status, user_id))
    conn.commit()
    conn.close()

    status_text = "✅ Одобрено" if action == "approve" else "❌ Отклонено"
    await query.edit_message_text(
        text=query.message.text_html + f"\n\n<b>{status_text}</b>",
        parse_mode="HTML"
    )

    # Уведомляем пользователя
    try:
        if action == "approve":
            await context.bot.send_message(
                chat_id=user_id,
                text="🎉 Твоя анкета одобрена!\nТеперь тебя могут найти другие студенты."
            )
        else:
            await context.bot.send_message(
                chat_id=user_id,
                text="К сожалению, твоя анкета была отклонена.\nТы можешь отредактировать её и отправить снова."
            )
    except:
        pass

def main():
    if not BOT_TOKEN:
        raise RuntimeError("Задай BOT_TOKEN в локальном .env-файле")
    if not WEBAPP_URL:
        raise RuntimeError("Задай WEBAPP_URL в локальном .env-файле")

    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)

    app = Application.builder().token(BOT_TOKEN).build()
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CallbackQueryHandler(moderation_callback, pattern="^(approve|reject)_"))

    print("Бот запущен...")
    app.run_polling(drop_pending_updates=True)

if __name__ == "__main__":
    main()