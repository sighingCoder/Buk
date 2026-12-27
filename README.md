# Buk

**So you never lose Record!**

A study logbook for subjects, daily notes and assignments. It saves on your device first, works offline and can sync through your Google account.

**Live app:** https://sighingcoder.github.io/Buk/

![Buk preview](preview.png)

## Features

- **Dashboard:** subject progress, latest notes and pending assignments at a glance
- **Subjects:** chapters with status (untouched, in progress, needs revision, done), notes and subtopics, drag to reorder
- **Daily notes:** dated entries in separate notebooks
- **Diary:** tasks with a subject and due date, least time left shown first on the dashboard
- **Hold to delete:** a one-second hold with a visible fill, to prevent accidents
- **Settings:** light or dark theme, Calm mode, sync, backup and a first-time tutorial
- **Installable:** add it to your home screen or desktop as a web app

## Your data

- Everything is saved in your browser first.
- Sign in with Google to sync between devices (Firebase Authentication and Cloud Firestore).
- In browsers that support the File System Access API, you can also keep a local `.json` file.
- You can download a backup at any time from Settings.

Clearing your browser's site data removes the on-device copy, so keep sync on or download backups.

## Accessibility

- Keyboard navigation with visible focus rings
- Calm mode turns off animations, and is on by default if your device asks for reduced motion
- Monochrome design, with urgency written in words

## Tech

Plain HTML, CSS and JavaScript with no build step. A service worker provides offline support.

| File | Purpose |
|---|---|
| `index.html` | Landing page and dashboard |
| `subjects.html`, `notes.html`, `diary.html` | Feature pages |
| `app.js` | App logic, storage and sync |
| `app.css` | Styles |
| `sw.js`, `manifest.json` | Offline support and installation |

## Run locally

```bash
git clone https://github.com/sighingCoder/Buk.git
cd Buk
python -m http.server 8000
```

Open http://localhost:8000. Opening the HTML files directly will not enable offline support or Google sign-in.

The install settings in `manifest.json` expect the app to be served from `/Buk/`. If you host your own copy, update those paths, use your own Firebase configuration in `app.js`, add your domain to Firebase's authorised domains and set Firestore rules so each user can only access their own data.

## Updating

When you change a file the app caches, bump the `CACHE` version in `sw.js`.

## Author

[sighingCoder](https://github.com/sighingCoder)
