# CrisisTriage AI

Turns messy flood emergency messages (English, Malay or mixed) into a shared, color-coded Live Relief Board, so volunteers can see what is needed, where, and who has already claimed it.

Track: Community-Led Crisis Response.

## What it does
- Paste a message (or click **Load Sample Flood Alert**) and press **Triage**.
- Nebius AI extracts each report: type (Rescue / Supply Offer / Shelter / Medical), urgency (Critical / High / Medium), location, people count, needed action.
- Uncertain fields are marked "unverified". The original message is kept on every card.
- Filters: All, Critical Rescue, Supplies Available, Unclaimed.
- **Claim / Assign Volunteer** is shared across devices. A card already claimed cannot be claimed again.
- **Clear board** resets everything.
- If the AI is unreachable, a basic keyword fallback keeps the demo working.

## Run it
Requires Node.js 18 or newer. No packages to install.

1. Copy `.env.example` to `.env` and set `NEBIUS_API_KEY`.
2. `node server.js`
3. Open http://localhost:3000

The API key stays on the server and is never sent to the browser.

## Tools used
Nebius Token Factory (Qwen3-30B-A3B-Instruct), Node.js, plain HTML/JS, Kiro.

## Notes
Demo only. Use fake data. Board data is saved in `board.json` (not committed).
