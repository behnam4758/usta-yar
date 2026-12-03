from fastapi import FastAPI

app = FastAPI(
    title="اوستا یار",
    description="سامانه مدیریت استادکاران و پیمانکاران",
    version="1.0.0"
)

@app.get("/")
def home():
    return {
        "message": "به اوستا یار خوش آمدید",
        "owner": "مدیریت اوستا یار",
        "status": "فعال"
    }

@app.get("/health")
def health():
    return {"status": "ok"}
