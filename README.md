# Form automation (Playwright + SurveyJS)

## Setup (Node 20.12+)
    npm install
    npx playwright install chromium
    cp .env.example .env
    cp form.example.json form.json
    cp data.example.json data.json

Fill in the three copied files, then run `npm start`.

Never commit `.env`, `auth.json`, `form.json`, `data.json` or `error.png`.

`npm run generate` rebuilds `data.json` from `form.json`. Put values that must be real in `data.overrides.json`.
