"""SEO Studio — Streamlit entry point.

Run locally:
    streamlit run streamlit_app.py

This file only bootstraps imports; the UI lives in seo_studio/ui/.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from seo_studio.ui.app import run

run()
