"""SEO Studio — a private, standalone, API-free SEO research toolkit.

The analysis core (crawler, audit, keywords, monetization, optimizer,
planner, reports) uses the Python standard library only. The optional UI
layer (seo_studio.ui, launched by streamlit_app.py / `serve`) runs on
Streamlit. No accounts, no cloud database, no third-party APIs, no AI
services. All analysis is deterministic and computed locally; every
estimate is labeled as a heuristic, never presented as measured data.
"""

__version__ = "1.1.0"

APP_NAME = "SEO Studio"
USER_AGENT = "SEOStudio/1.1 (private SEO audit tool; respects robots.txt)"
