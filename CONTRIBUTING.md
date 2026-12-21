# Working on delaplex.com — team guide

Merging into `main` publishes the site to **delaplex.com and new.delaplex.com** within a few minutes.
Nobody uploads files to the server by hand any more.

## Task flow

1. **Every change starts as an Issue** (Issues → New issue → "Website task"). Assign it to a person and add it to the project board.
2. Board columns: **To do → In progress → In review → Done**. Move your card when you start.
3. **Make a branch for the task** named after the issue: `42-fix-about-banner`.
4. Commit with messages that say what changed: `About page: new leadership photos (#42)`.
   `#42` links the commit to the issue.
5. **Open a pull request** into `main` and write `Closes #42` in the description.
   GitHub runs the checks automatically: syntax, app start-up, and the key pages answering correctly.
   A red ❌ means do not merge.
6. **A reviewer approves** the pull request and merges it. The issue closes and the deploy starts.
7. The **Actions** tab shows the deploy. Green ✅ means live. Red ❌ means the server kept the previous version and nothing broke; read the log.

## Rules

- Never commit `.env`, passwords, API keys, database files or `node_modules`. `.gitignore` already blocks the usual ones.
- **CMS content edits (text, images, blog posts) are done in the admin panel and do not need a deploy.**
- Don't edit the minified `dist/assets/*.js` files by hand except via `dev/patch_bundle.py`; see DEVELOPER-NOTES.md.
- Redirects for old URLs live in `deploy/hostgator/delaplex-redirects.conf`; a change there is applied to Apache automatically on deploy.

## History

- **What is live:** the latest green run in Actions, or on the server `cat /home/delaplex/delaplex/app/DEPLOYED-COMMIT`.
- **Who changed what and when:** the commit history and closed pull requests.
- **Undo a bad change:** open its merged pull request → **Revert** → merge the revert PR. That deploys the previous code.
