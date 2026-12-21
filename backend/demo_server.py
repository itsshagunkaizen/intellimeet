from pathlib import Path
from main import app
from starlette.routing import Route
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"

async def demo_index(request):
    return FileResponse(dist / "index.html")

app.router.routes.insert(0, Route("/", demo_index, methods=["GET"]))
app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
