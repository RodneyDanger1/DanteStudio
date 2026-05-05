# ============================================================
# Dockerfile — ADK Virtual Company Manager Backend
# ============================================================
# GROUND ZERO COMPLIANCE:
#   - python:3.12-bookworm (not slim) for native lib support. Issue #24, #90.
#   - Playwright chromium pre-installed. Issue #59, #134.
#   - Node.js pre-installed for MCP servers. Issue #116.
#   - Single uvicorn worker. Issue #127.
#   - --timeout=3600 set at Cloud Run deploy, not here.
# ============================================================

FROM python:3.12-bookworm

# Install system dependencies for native Python packages and Playwright
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpango1.0-dev \
    libcairo2-dev \
    nodejs \
    npm \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /app

# Copy and install Python dependencies first (Docker layer caching)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Pre-install Playwright Chromium (Issue #59, #134)
# Only install chromium, not all browsers, to keep image size manageable
RUN pip install playwright && \
    playwright install --with-deps chromium

# Copy application code
COPY . .

# Expose port
EXPOSE 8080

# Run with single worker (Issue #127)
# Cloud Run handles horizontal scaling across instances
CMD uvicorn main:app --host 0.0.0.0 --port ${PORT:-8080} --workers 1
