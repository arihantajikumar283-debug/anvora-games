# DEAD LOCK

ANVORA GAMES - Developed by Arihant

A 2D browser shooter built with HTML, CSS, JavaScript and Phaser 3.80.1.
Current state: **Player vs Robot works locally. Online multiplayer is NOT implemented yet.**
The Multiplayer 1V1 screens (Quick Match, Private Rooms) exist in the interface, but there is no server, so they report
"ONLINE MATCHMAKING NOT CONNECTED YET".

## Folder structure

```
DEAD-LOCK/
├── index.html
├── css/
│   └── style.css
├── js/
│   ├── main.js
│   └── phaser.min.js        (Phaser 3.80.1, offline fallback for the CDN copy)
├── assets/
│   ├── logo/
│   │   ├── anvora-logo.png
│   │   └── dead-lock-logo.svg
│   └── audio/               (see "Audio files" below)
└── README.md
```

## Run locally

Open the folder in a terminal and start any static web server, then open the address it prints.
Do not open `index.html` by double-clicking it: browsers block some features on `file://` pages.

```
python3 -m http.server 8080      # then open http://localhost:8080
```

or

```
npx serve .
```

## Audio files

The game looks for its sounds in `assets/audio/` using exactly these names. This folder is currently empty because no
audio files were provided. Until you add them, the game still runs: sounds fall back to simple built-in beeps or stay
silent, and the browser console will show "not found" messages for the missing files.

Intro: `intro_music.ogg`

Game (names as listed in `js/main.js`):
`lobby_music.ogg`, `victory_sting.ogg`, `defeat_sting.ogg`, `reload.ogg`, `button_click.ogg`, `pistol.ogg`,
`assault_rifle.ogg`, `shotgun.ogg`, `sniper.ogg`, `rocket_launch.ogg`, `rocket_hit.ogg`, `damage_female.ogg`,
`damage_male.ogg`

Optional: `match_bell.ogg`, `countdown.ogg`, `running.ogg`

Put your original `.ogg` files here with these exact names.

## Phaser

`index.html` loads Phaser from cdnjs first. If that fails (offline, blocked), it loads `js/phaser.min.js`.

## Deploying to Cloudflare Pages

This is a static site with no build step. Set the build command to empty and the output directory to `/` (the folder that
contains `index.html`). Upload the audio files first, or the deployed game will be silent.

## Version note

`index.html` contains `<meta name="bulletrift-version" content="9">` and `js/main.js` has `VERSION = '9'`. They must match
or the game shows an error. Change both together.
