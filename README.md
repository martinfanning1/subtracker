# Touchline

A shared soccer match tracker for coaches. Create multiple games from one club squad, keep coaches in sync, and follow player minutes and positions through every substitution.

The match screen is touch-friendly on phones, with thumb-sized bottom navigation, a persistent match action bar, and an easy-to-scroll substitutes list. To make a quick mobile substitution, tap the position first and then tap the player on the bench.

## Set up the shared app

This is a static web app backed by Supabase. It needs a Supabase project before sign-in or shared data can work.

1. Create a Supabase project.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql). This creates the tables, coach invite flow, row-level security policies, score and game-deletion functions, and Realtime publication. For an existing installation, run the updated schema again to enable the latest features without resetting game data; it also removes the old scheduled-duration limit on match time.
3. In **Authentication → Providers**, enable the Email provider. In **Authentication → Settings → User Signups**, turn off **Allow new users to sign up** so only accounts you create in the dashboard can access the app.
4. Copy the project URL and its **public anon/publishable key** into [`supabase-config.js`](./supabase-config.js). If you test on localhost but want password-reset links to open the deployed app, set `authRedirectUrl` to the deployed app URL (for example, `https://your-site.example.com/`).
5. Serve the repository as a static site over HTTP(S) and open it in a browser. The app uses the Supabase JavaScript client from jsDelivr; no build step is required.

In Supabase **Authentication → URL Configuration**, set **Site URL** to your deployed app URL and add that exact URL under **Redirect URLs**. The app sends `authRedirectUrl` when set; otherwise, it uses the current page URL without any old auth tokens. Allow the deployed URL for password-reset links. For local testing, also allow `http://localhost:3000/**` under **Redirect URLs**.

## Create coach accounts

Public account creation is disabled in the app and should also be disabled in Supabase as described above. To add a coach, open **Authentication → Users** in the Supabase Dashboard and create a user with that coach's individual email address and an initial password. Ensure the account is confirmed before sharing the credentials. Do not send coaches a shared login.

Give each coach their login details privately. They can sign in directly; no signup or confirmation email is needed for accounts you create and confirm in the dashboard. Password recovery still sends an email and may be limited by Supabase's default SMTP rate and recipient restrictions. If a coach cannot receive that email, an admin will need to help them regain access through the Supabase Dashboard.

For an existing unconfirmed account, confirm that same user in **Authentication → Users** rather than deleting and recreating it; its existing club membership is tied to that user ID.

Never put a Supabase service-role/secret key in `supabase-config.js`. The browser uses the public key; row-level security protects the data. Keep the Supabase project’s email and URL redirect settings restricted to the domains you use.

## First use

- The first coach signs in with an admin-provisioned account and creates the club workspace. Other coaches sign in with their own provisioned accounts and join using the club invite code.
- The signed-in app includes a **How to use** page with a step-by-step guide for coaches.
- Add the club squad from the **Club squad** page, one player per line. A shirt number is optional (`#12 Jamie Lee`).
- Create a game, open **Players**, select the match squad, and mark the starting players. Start the game when the number of starters matches the selected formation.
- The game clock, player changes, and match log sync through Supabase Realtime. Pausing the clock does not release those players for another live game.

## Match tracking

- Choose 1–120 scheduled minutes per half and 1–4 halves. The shared clock counts up and continues past the scheduled half and match lengths. Coaches can pause and resume it manually, and use **End game** to stop the match and lock changes.
- Formations include 4-4-2, 4-3-3, 4-2-3-1, 3-5-2, and 3-4-3. Formation numbers count outfield players only, from defence to attack: `2-2-1` means two defenders, two midfielders, and one attacker. A separate goalkeeper is added automatically, so that example requires six starters total. Custom formations work the same way, e.g. `2-3-1` for seven-a-side.
- During setup, tap an empty pitch **+** and then a match-squad player to place them as a starter; tap a player first and then an empty position to do the same. Use **Players** to add anyone missing from the match squad. During a live game, tap a position and then a bench player, or select a player first and tap a position. Drag-and-drop is supported on desktop; tap-to-select is the reliable option on touch screens. Moving onto an occupied position swaps players. Use **Take off** or drop an active player onto the match squad to put them on the bench.
- Player stats include time on the pitch, time on the bench, and playing time by position. The least-played players sort to the top. The match log is paginated and can be filtered by goals, substitutions, position changes, formation changes, or match milestones.
- Match times display minutes and seconds. In the stats table, tap **Status** or **Played** to sort; the **Changes** log is collapsed until opened.
- Use **PDF report** from a match to open a print-ready report; choose **Save as PDF** in the browser’s print dialog. Use **CSV** to download the match details, player and position minutes, goals, and full event timeline as spreadsheet-friendly rows.
- The match clock panel includes the score. While the game is live, tap your team’s **+ Goal** and choose the player currently on the pitch; their position is saved with the goal. Tap the opposition’s **+ Goal** to increment its score. **Undo last goal** removes the most recently recorded goal and corrects the score. Goal updates are shared with other coaches and can be viewed using the **Goals** match-log filter.
- Delete a game from its card on the **Games** screen. This removes its match history for all coaches; deleting the whole game is allowed even if players have played, while individual played-player records remain protected.
- Players assigned to another live game are unavailable for this match. The database also checks club membership and match-player availability under row-level security.

Each coach can manage a game, and updates are broadcast to other coaches in that club. Simultaneous edits to the same player may still race; refresh/realtime updates show the latest saved state. Formal email invitations and a complete audit trail are not included.
