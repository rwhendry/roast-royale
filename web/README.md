# Roast Royale

Run `npm install` and `npm run dev` from this directory. Without Supabase credentials, the app opens in demo mode and plays a scripted final. You can queue exhibitions and vote locally.

To connect to the tournament, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env.local`. The frontend queues battles and records votes. The separate runner writes burns and declares the winner.

Run `npm run build` to build the app into `dist/`.
