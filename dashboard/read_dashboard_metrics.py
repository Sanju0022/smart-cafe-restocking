"""Opens the offline dashboard in a headless browser, waits for the AI agent to finish training, and prints the numbers it shows (window.__SCR) as JSON."""
import json, os, sys
from playwright.sync_api import sync_playwright
page = "file://" + os.path.join(os.path.dirname(os.path.abspath(__file__)), "smart_cafe_restock_offline.html")
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page()
    pg.goto(page); pg.wait_for_function("window.__SCR && window.__SCR.plans && window.__SCR.plans.rl", timeout=180000)
    print(json.dumps(pg.evaluate("window.__SCR"))); b.close()
