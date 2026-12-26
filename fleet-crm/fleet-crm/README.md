# Fleet Lead CRM

1. Create a project at supabase.com.
2. SQL Editor: paste `supabase/schema.sql` and run it.
2b. Then run `supabase/update.sql` the same way.
3. Copy `.env.local.example` to `.env.local` and fill in your project URL and publishable key. Never put the secret key here.
4. `npm install`, then `npm run dev`, and open http://localhost:3000
5. Create your account and confirm the email. Then in Supabase, under Authentication, turn off new sign-ups while it is just you.
6. Import a backup from the prototype, then any FMCSA CSVs.
