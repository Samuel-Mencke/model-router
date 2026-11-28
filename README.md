# Model Router

GLM gateway with OpenAI and Anthropic compatible endpoints.

![Dashboard](screenshots/dashboard.png)

![Models](screenshots/models.png)

Screenshots use demo data.

## Local setup

Node.js 22+, pnpm.

Backend:
```bash
cd backend
npm ci
read -rs -p "Admin password: " password; echo
printf '%s' "$password" | node setup-admin.mjs
unset password
read -rs -p "Z.ai API key: " ZAI_API_KEY; echo
export ZAI_API_KEY
node console-api.mjs
```

Frontend (separate terminal):
```bash
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

Open http://localhost:3000 and create an API key in the dashboard. For deployment, use HTTPS and set `MODEL_ROUTER_ORIGIN` to your public frontend URL. Runtime data stays in `backend/data/` by default.
