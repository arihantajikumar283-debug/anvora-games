// DEAD LOCK (internal name BULLETRIFT) - lobby + robot mode + private rooms
// Anvora Games - Developed by Arihant
(function () {
  'use strict';
  const VERSION = '10';   // must match <meta name="bulletrift-version"> in index.html
  // Missing elements (for example an older index.html) must never crash the rest of the buttons.
  const $ = (id) => document.getElementById(id) || document.createElement('div');
  const vm = document.querySelector('meta[name="bulletrift-version"]');
  if (!vm || vm.content !== VERSION) {
    const e = $('error'); e.textContent = 'index.html and js/main.js are from different versions. Replace all three files (index.html, style.css, js/main.js) with the newest copies, then refresh.'; e.hidden = false;
  }
  let game = null;
  const W = 960, H = 540, OUT = 0x101028;

  // ---- Weapon table (edit numbers here to rebalance) ----
  const WEAPONS = {
    pistol:  { name: 'Pistol',        desc: 'Balanced starter. Reliable at any range.',        pref: 300, dmg: 12, interval: 260,  speed: 900,  range: 700,  spread: 0.02, pellets: 1, mag: 12, reload: 1000 },
    rifle:   { name: 'Assault Rifle', desc: 'Rapid fire for sustained medium-range fights.',   pref: 280, dmg: 7,  interval: 110,  speed: 850,  range: 650,  spread: 0.07, pellets: 1, mag: 30, reload: 1500 },
    shotgun: { name: 'Shotgun',       desc: 'Devastating up close, weak at long range.',       pref: 150, dmg: 7,  interval: 850,  speed: 800,  range: 340,  spread: 0.2,  pellets: 6, mag: 6,  reload: 1800 },
    sniper:  { name: 'Sniper Rifle',  desc: 'Accurate, powerful shots. Slow to fire.',         pref: 520, dmg: 45, interval: 1150, speed: 1100, range: 1400, spread: 0,    pellets: 1, mag: 4,  reload: 2000 },
    // Three newer weapons (Player vs Robot; online only once the match service lists them, see MP_NEW_WEAPONS). DPS: laser 45, flame 50 (but only ~170px), viper 62 (short/medium range).
    laser:   { name: 'Laser Gun',     desc: 'Continuous red beam. 3 s of charge, 4 s recharge.', pref: 330, dmg: 4,  interval: 100,  speed: 1500, range: 900,  spread: 0,    pellets: 1, mag: 30, reload: 4000 },   // beam: one damage tick every 100 ms, 30 ticks = 3 s battery
    flame:   { name: 'Flame Gun',     desc: 'Short-range fire stream. Hold to burn.',           pref: 95,  dmg: 3,  interval: 60,   speed: 480,  range: 170,  spread: 0.14, pellets: 1, mag: 80, reload: 2400 },
    viper:   { name: 'Viper SMG',     desc: 'Very fast, light bullets. Close to medium.',       pref: 200, dmg: 4,  interval: 65,   speed: 800,  range: 420,  spread: 0.1,  pellets: 1, mag: 40, reload: 1700 },
    // Used by the IMPOSSIBLE robot; the player unlocks it by beating IMPOSSIBLE on every map (see rocketUnlocked). Not in KEYS (UKEYS lists it for the menus). One hit = 50 damage = half of the 100 health.
    rocket:  { name: 'Rocket Launcher', desc: 'Unlockable. One hit takes half health.',    pref: 430, dmg: 50, interval: 1700, speed: 560,  range: 1300, spread: 0,    pellets: 1, mag: 4,  reload: 2400 }
  };
  const KEYS = Object.keys(WEAPONS).filter((k) => k !== 'rocket');
  const NEW_WEAPONS = ['laser', 'flame', 'viper'];
  const BOT_KEYS = KEYS.filter((k) => !NEW_WEAPONS.includes(k));                     // the robot keeps choosing from the original four, exactly as before
  // Online: the Cloudflare match service validates every shot against ITS weapon table. It only knows the original four until shared/gamedata.js on the Worker lists the new ones.
  // Set this to true ONLY after that backend update is deployed (otherwise online hits from the new weapons would be rejected).
  const MP_NEW_WEAPONS = true;
  const mpWeaponOk = (k) => !!WEAPONS[k] && k !== 'rocket' && (MP_NEW_WEAPONS || !NEW_WEAPONS.includes(k));
  const UKEYS = [...KEYS, 'rocket'];                 // weapons shown in the menus (the rocket launcher is locked until earned)
  // ---- Robot difficulty (Play vs Robot only). 'normal' is exactly the robot as it always was. Every level keeps the same rules: same health, same ammo and
  // reload, same jump, and it can never shoot faster than the weapon's own interval (canFire); its top walking speed stays far below the player's 260.
  //   react  = ms it is behind on where you are (aims at where you WERE)      aimErr = random aim error (radians) on every shot
  //   lead   = 0..1 aims ahead of your movement                               think  = [min,max] ms between decisions (movement / platform choice)
  //   speed  = walking speed                                                   shotMul/shotRand = pause between shots: weapon interval x shotMul + random ms
  //   fire   = chance it takes a ready shot       engage = chance it acts on a decision (otherwise it idles)      first = ms before its first shot
  //   dodge  = chance to jump away from a bullet coming at it    hop = chance of a random hop     climb = chance to go after you on a higher platform
  //   prefMul= preferred fighting distance (smaller = more aggressive)  strafe = keeps moving sideways instead of standing   reloadAt = reloads under this share of the mag
  const DIFFS = {
    noob:       { name: 'NOOB',       desc: 'Very slow reactions and wild aim. Wanders, misses a lot, rarely dodges.',      react: 650, aimErr: 0.42, lead: 0,    think: [900, 1700], speed: 80,  shotMul: 3.2, shotRand: [600, 1400], fire: 0.6,  engage: 0.55, first: 3200, dodge: 0,    hop: 0.02, climb: 0.3,  prefMul: 1.4,  strafe: false, reloadAt: 0.3 },
    easy:       { name: 'EASY',       desc: 'Beginner friendly. Slowish reactions, loose aim, shoots less often.',          react: 360, aimErr: 0.24, lead: 0,    think: [600, 1200], speed: 105, shotMul: 2.4, shotRand: [400, 1000], fire: 0.85, engage: 0.8,  first: 2300, dodge: 0.08, hop: 0.08, climb: 0.7,  prefMul: 1.2,  strafe: false, reloadAt: 0.3 },
    normal:     { name: 'NORMAL',     desc: 'Balanced opponent: the standard robot.',                                       react: 0,   aimErr: 0.1,  lead: 0,    think: [350, 800],  speed: 125, shotMul: 1.8, shotRand: [250, 700],  fire: 1,    engage: 1,    first: 1500, dodge: 0,    hop: 0.12, climb: 1,    prefMul: 1,    strafe: false, reloadAt: 0.3 },
    hard:       { name: 'HARD',       desc: 'Fast reactions, accurate aim that leads your movement, dodges and strafes.',   react: 0,   aimErr: 0.05, lead: 0.6,  think: [220, 500],  speed: 140, shotMul: 1.3, shotRand: [120, 380],  fire: 1,    engage: 1,    first: 1000, dodge: 0.35, hop: 0.2,  climb: 1,    prefMul: 0.92, strafe: true,  reloadAt: 0.4 },
    impossible: { name: 'IMPOSSIBLE', desc: 'Near-perfect aim, instant decisions, relentless pressure. Fair rules, no cheats.', react: 0, aimErr: 0.012, lead: 1,  think: [110, 260],  speed: 150, shotMul: 1.0, shotRand: [30, 120],   fire: 1,    engage: 1,    first: 600,  dodge: 0.75, hop: 0.25, climb: 1,    prefMul: 0.85, strafe: true,  reloadAt: 0.5 }
  };
  // Extra robot behaviour per level: sight = how long after it actually SEES you before it may fire, mov = extra aim error while you run, spray = extra error per shot of a burst,
  // kite = health share below which it backs away to keep its distance. (No health bonus, no extra ammo, no shooting through walls at any level.)
  const AIX = { noob: { sight: 750, mov: 0, spray: 0.02, kite: 0 }, easy: { sight: 480, mov: 0.2, spray: 0.01, kite: 0 }, normal: { sight: 300, mov: 0.4, spray: 0.012, kite: 0 }, hard: { sight: 190, mov: 0.8, spray: 0.005, kite: 0.25 }, impossible: { sight: 130, mov: 1, spray: 0.002, kite: 0.3 } };
  const DIFF_KEYS = ['noob', 'easy', 'normal', 'hard', 'impossible'];
  const diff = () => DIFFS[S.difficulty] || DIFFS.normal;
  // ---- Maps. 'neon' is the original arena (built by drawBackground + buildArena, untouched). 'nature' is built from its own solids list. ----
  // solids = [left, top, width, height, kind]. The SAME list makes the collision bodies, the bullet/robot rectangles and the painted rocks,
  // so the visible rock is exactly what you stand on and what bullets hit. Mirror-symmetric about x = 480 (fair for both sides).
  // Navigation rules this layout follows (robot AI + jump height 148): steps <= 56 (robot hops <= 62), ledges <= 120 above the surface
  // they are reached from (robot climbs <= 130), nothing under a ledge or at a climb take-off point, >= 62 clear height under every ledge.
  const MAPS = {
    neon: { name: 'NEON ARENA', blurb: 'Steel platforms around a glowing central bunker.', spawnY: 440, preview: 'data:image/jpeg;base64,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' },
    nature: {
      name: 'NATURE ARENA', blurb: 'A grassy rock island: sunken valley, floating ledges, waterfalls.', spawnY: 392, preview: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAwICQsJCAwLCgsODQwOEh4UEhEREiUbHBYeLCcuLisnKyoxN0Y7MTRCNCorPVM+QkhKTk9OLztWXFVMW0ZNTkv/2wBDAQ0ODhIQEiQUFCRLMisyS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0v/wAARCAC0AUADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDa1TUrfSrQ3FyTtzhVHVj6Cubi8doZsSWLLFnqsmWH4Yo+IkcmyykGfKBZT6BjjH6A1xVejKTT0POo0YzjzSPYLW4iu7eOeBw8UgyrDuKlxWD4HjkTQUMmcPIzJn+7/wDrzXQYq0zC1m0NxRinYp8UEkxxGhb6U72BJvYixRir8OlTu4DgIvc5zV9NNt4xzHuPqxrKVaKNY0ZyMHFGK6A2Ns3Hkr+HFVLrSiBut8n1Umkq0WOVCaVzKxRip5bWaIZeNgPXHFRYrVNPYxaa3G4oxTsUYpgNxRinYoxQA3FR3My21vLPJnZGpY49AKmxUF9bm6sp4A20yxsmfTIqZN8rtuOKXMr7HML42XIZtPcRE8tv7flWprOvJpjwRpbvcSTLvADbcLXPf8IrrDwpau8At1csPn4BPBPTNbWu6Ne3FzZXNg8fmWybMOcdDkGsIynrY6pxpXjfbyJ9G15NTkuInt3t5YF3MrHPFZp8aLy6afI0QPDeYASM+mPereg6NeW11eXN80Ye4TZtjOepyTWEfB+pqTGv2Zl6By3OPXpmtLz5V3MrUudq+nQ7i3lW4gjmjzskUMufQipQKisrf7NZwQFt3lRqmfXAxU4FaNmKACnAUAVJHGzttRSx9BWTZokNApQKtJp87EZUD6mr0enxIPmBc+p6VjKaNo05MyQKUCtn7LB/zyWoptPUgmLKn0J4NZ85p7JozMUuKna1mQZMZx7c1Hipchco3FGKfikxS5gsMxSYqTFIRVJiaIyKr3t1DY2slxcPsjjGSatEVzPxAjlfQSY87UkVnx6U3JpaFU4KUrMyZfH/AO+IiscxZ6s+GNdPpGqW+r2guLcng4ZT1U+hryKu2+HEcub2TB8o7V9i3NU1yWaZrOEZRelrHW3VrDeQPBcRrJE4wVasSPwZpKTeYUldQc7GkytdFijFdh5qutmMRFRQqKFVRgAdAKXFOxRii4WsNxW9YywtbqEIAUcr3BrDxSjIORkGonDnVjSnPkdzovNjHf8ASgzp7/lXP+bJ/wA9G/Ol82Uf8tG/OsvYeZv9Y8je89Pf8qXzkPc/lWB50v8Az0b86QySH+Nvzo9h5h9Y8jfaWJVJLgD3rn7go07tEMITwKQ5PUk/WkxWkKfIY1KnP0G4oxTsUYrQyG4oxTsVdttOaVQ7tsU9BjJNJyUdWVGDk7IoYp6QySfcRm+grYh0yFGDHc2OzdKubMDA6elYyrrobxw7e5zptZ1GTE4/CoyMHBrptpqG5s47hfmGGHRh1pKv3HLDaaM57FGK05NKIH7uTJ9GGKz3RkYqwww4IraM1LY55QlHcaBSgUoFKBQ2JIAK1dMeIRbMgPnJ96zAKcBWM1dWNoPldze82Md6Tz09/wAqxg7gY3t+dKHf+8fzrHlR0e1Njz09/wAqPPT1P5Vkh3/vH86Xc394/nUvlK9ozWEkZ/iA+tZ92yPLlPTkjvUXJ6mnKpYgDqazbQ73GYoxV5LVFHzkk+gpslqMExk8djWftFew/Zu1ykRSEVIRQkbSPtUc1omZtERFRyxLMjRugdWGCpGcitNbBcfM5J9hVmG3SEYQc9yetXdWsxqDvc4GT4fafJMZFjuUQnOxW4rbtdPj023WCCHyYl6DFdNg0FMjB5HpRFpO5clKSs2c3ijFOxRivQuedYbijFOxRii4WG4oxTsUYouFhuKMU7FGKLhYbijFOxRii4WG4oxTsUYouFhuKMU7FIxCjLECi4WExWla6iqRhJVOQMAjvWUJQzbUGfegTqDhhg1nLllozSPPDVG2dQTsy/rR9vX++tZCkMMgg0uKn2US/bSNb7ev99KT+0E7sv5GsrFGKPZRD20jUfU0AOFLH2rMldpZGdurGkxRirjCMdjOc5T3EApQKUClAoZKACnAUAUoFZs0QAU4CgUorJloAKcKBSismaIUVYswPNGfSq9PjYowYdRWUjSOjLx60q/eFMWVHGSdp96R5kQfKdzVyKnLmOnmVirOAJWx60kMphfcBnsRSMcnJpprsicrepe+2r2GPrTTej1WqRpprVCc2Xvtn+0v5UfbgP4l/KqBpprRJEuoyPFGKHZI1LSOqKOpY4H51Xn1G1t3KyO2FALsqFlQHpuIGBXQ5Jbs5bXLGKMVWm1G2hZwxkYR8SMkbMqfUgYq0jK6K6MGVhkEHIIoUk3ZMLCYoxTsUYqrhYbijFOxRigLDcUYp2KMUBYbijFOxRigLDcVUnYySYHIHAqxcPsTjqajgi2jcep6VEpGkI9R0Uexcd+9Vbj5bjHZhmr2KpX6/Op9qzW5q9gjbY4PvV6s5DuXPfvV+A7oh6jitIsymuo7FGKdijFWZ2G4oxTsUYoCw3FOAoxSM6J95gKiTSV2NDgKWoDdoOgJpBeL/cP51zutT7lItClFQLdxHrkfUVOrKwypBHtU80ZbMtCinCkpRUs0QtKPWkFO71DLQtIaPWjtU2HcSkpaSqSJY00hp2KStESxppDTbi4htk3zypEmcbnYAZ/GnAh1DKQykZBByCK0RDMPVJ4p76zhjmQMsro5eIuinb2J+XfxgD3NZRYabJdacL6FLRx5rPIhLJu4ZQFGOg4BxVyW2eSWXS55YhaQusgzkSOhO4e3XIz7etVbeYQyT2UMMsv71mUIhbeDzgn1AIByfSvKxE3Oo7rbp+or2VkWbDUBZWUenmC582MHywYmzKueHHHfPOe9M0rU7yKL7Bb2SPcwbi0DyYZQWJ6j5QOcdSfanNZXWl2kc32qViiKJ4kYDKDPyqwGRjJ+uKjhjk0+7093aJ7dHwkqk7mDggEjHqRnk5qKdV025QerG7dTct9QEk629xC9vOwyqsQyvjrtYcH6cGruKwb+UXF1aJDzJ56FD9GBJ+gANdBivWwleVaF5GTt0G4oxTsUYrquFhuKMU7FGKLhYbiinYqObJGwd+v0pN2BK7IAPNkLn7o6VLij5UHYAVG0yjoCaybudC0JMVVvVyB9KsxvvGe/eorkZx9KFuD2KEbbW9jV+0bDFfXms8jmrNtJgg91NXchq6NHFGKdR0q7mVhuKZJIsYyx/Cop7sD5Y+T61UZixyTk1yVcUo6R1YiaS4ZuF+UVDSZozXnynKbvJjFopM0ZqQFpVYqcqSD7U3NGaALcV6w4kG4eo61djkWQZQg1j5pUdkbcpIPtW0azW+pam0bfSlFUYL8NhZeD/eFXgQVypBB7it1JS2NlJMO1Ao7UCnYdxKSk3oW2h1LemazbqSa9uJraGd7eKHCvJHjezEZwCegAI5689qUpxhHmYivcTR3d/eRTTMFtiqLGkpUDKgljggk849sVnw63cWJm8yT7TbRS7FRlJmK4BOCPvEZ7j05rN1TSGs7qF7aS4uHlYgI0jF2Y8nJBGQe/p1zToVv9ImzDZiN7hvLRGcFckjA3A8HI5zwfWuL2snPmi9+hF9TU1HVHe4iuLWzmmljhJ8raDlGIw6sCQOmMHmqdvqWo6XFZxbbFrW5c+XIhdtu45AxxxzVuXSbjSbdfsl6ZLqceWImjBViMt8uMbQMnk54qnFp9/pyQS3qw3a2wykcRIKnn5ufvHk+lXUnOnO7smDNHUNW0aeSNdQhcJ/BNIu0AHv13Ae+MU69ks7cQ/wBnTWyvbb/3QYBXUjLAN03cA9e1ZajyJYra5WGESviS6VsuT3zuHU8c9Paq15qMcMkWlwyC4sIisgbCkoqnJA6BunbnnvV/WXUTi43v+RKVzQvLq+v40ghs5Q08ZePJUZXjJ68nB6VIlqs8ka6lJHaW8OAEedVkYqPlHB+UDr1yazI5TJPLPZ3T2MkhYQQOm0KCPmIBHBJGcD9KUXdneSQiFLaxe1XbK0y5zkdOOo77iawp+zgk+W7CyOusdPtLXMtum5nGPNZy5I+pPT6VbxXLeHpprPW5NOcKI5FLhUOUBAyGX0B5yK6puFJ9BmvXozjOCcVYmwySRI/vuF+poRlkGUYMPUGsoyGX5yck0y0mMV4Np+RjgjtWEcVeVraEXNrFGKZNOkcbNvUkDOM1lTSsQX8w7uoINa1K6p6bjbsa5woJPQVSeVmJI4zSR3TT2yhj838R9abirUlJXRpHuIeetGKXFGKZQIxRsipJyGCkdKrs/JC9qjWdlk8tzkHoax9tDm5SedbDGHzH60IdrZomZQWwfmB6UCWCJ0N0zJG3dVJNDxEFcFJN2NNLhEgUseemB1NVJ7l5ePur6CqBv4CxC+ZgHgmM8ipwwKhhypGc1yVMRKei2M2OzRmkJwCT0AyTVU38IOCJP++DXOBbzRmlcbHKblYgAnBzjNNzQnfVA007MXNGaTNGaYC5ozTQwPQ0pODg9aBC5ozSZozQMXNSRTyQn5GwPTtUWaM0J22A1IdQRhiQbT6jpU10W+wyTQsrAD+E84rFzShivQkfStVVdrMvnfUZJKuVKnkHORVWe6ms7maZVaeGch22gsyNgA8DkggDpVyMiN9wVSR6jNPjlQOWEMZY9eKyspKzM1oYq6jdNqFtdpaNOpBjWOP74DAHODxnHJHoecdKs6jdnUm+wwxyLcuQNjrhl/2voOufaqyfatEmVyouLZA43hgHRWIIyD15GM9x9KsWd0bhptSF6bNf9QgCqxboec579AOetZqMVJXWiNtHsXvEF1Lb38TWyrJMLaTG5gBHllw7Z6A4P1xXPgLerk28M10z7AsspaWb/aGQAF689OPpUZ1jfdTvdssrieNmCjiZFA+6P1xU+va3FfLEbKVjNE+8SIPmTsRz3PTHvWlWXPO6W4XKmutfbws9vD5eGYJv3FuOcnpnGSB0q1LfWV/LCs24W8YDBVUoQ4xtXPbHXg1DqFjf3UYZpYi0ZyETI3+oyen+eapfbnfSWslRUjjbaQzYZQW9O5GalRukTFOS0LOoTj9/b73ki8sSLuYsUYeh689verD2eoaGhkdYZUu03HEhXDqoyGBzn8PU/hNoun20dzK7q7yRsrr5jlsEg8+5yO9bGpyQX1p9jmgEi5zkkgqfbFbqnTjTvJ7lSj7NuMjP8Pxf2brEf2545HlgEMToTiLaMkc9c46+2MV0s2oxrxGC5/IVw9hNaR7r2S+fdDJsWCQh2C9M+uTz9PzrcW+tnVWE6AN0DMAfy/EfnThWnGHKiWna5K6ncSvAJ6A0ImDk1H9ttcgfaYcn/poKPttrj/j4i6bs7xjH+TWVrmaiT0wx89eKElSTdsdX2nB2sDg+hp1ILCr8owKeCdp4JqCSZIwdx6dcDpUkc6GMHPai/YTYizMr4VjtPrUvnP6iqynMhNSZq1OS2Y02BkZGPGQTmo8mR8mpKKgVh2ATnAJrl7a4hlhUzASy5zI0h53ZyR17GuqtWXzpRIm4CPcPbGc1z2r6daySxS+QvmTEbyMjPvx3rV0koqUtmaQcbtMi+0WoZW8pN3TPpj8fakNxY4KtCn0xxzx6+lWZNAsF+URkn03t/jVP+ybMXawtDsQ9TuY/TvWfLT8y70/Me09njLwx4OAeM/19hUgltAQdiA46ge+cdfWku9AtLeAvHEWfOANzf41PD4dsTGjGNlYjJ+Zhj9aHCn5hen5lO4niS3LW6iKRMCMqcEEEYHX8MV056muft7G0tNUO2JTsUlWbLEH1GTW/dusc0QAwPKG4e9aKmnFyjsjOcoppIaxZsAgYHepY2BXrz3qATIe+KQgMcqRWN0QK5zKSpp/zMwLEcelR5EfLcn0FILuJgYyCr9gRTAnpAc9KI5AvDcVG0i+YW6CgLkuaKgaf+6PzqKS4VBulkCL3JIAqbody5uUH5jimq2SwByAeDVBrq1kYiOdSpOBlwDn/ACait7xBIUM6EEZU7hyM4FF7BqbERBz6g1l6yQs8JkhM8ZUqqdvMJGM/0J4HNTJe2qtunmART83lkFvXp64IrP1K+smjVo7r7TBNLt8nAV1GeCD13Dj6+1VuOKe5ULpbLH5wZ5IJUMtu+HRxngL6gdvcd6fdXdvdapFcR20gtyjgiNSN5xgNgc4AJGfcVr2+l2ltL5qxl5gf9ZIxZv1rIulfRb2J9+61k3KnPzJ3/IetJrr1LTb2KtoVs7lLmFi6TM+LZT80J7nk9eOfrT5o5LiGWZLdUMriRZS+HiIAHT14zx61PdXsLB5FVQ8gw0hAyR/Wora3v2jMQtZVDuWw42qM+pqVd6k8zeqNuszW7KKa1luMbZo13bl/iA5wfWtOqmrv5emXJ7lCo/Hj+tEdGKDakrC28hS9yDw8X54P/wBeq2rag6STQWymWaRDkA42cdc+vtTJxOZ4UtTh2ViWx90HHPtV6zsIoLYqvzMeWfuTVaJXZ1YpJVWzKt9StFhVQsQUDAGB/hUq6tDtUsyqT9KmsbC2lkle5t0Zi2QSoPFP1HT7OGJWhgiGWGTsHrVctN9DK9PsVW1mEE4CkeuR1/KozrkKgZCk+2K2l0ewKgi2iORn7g/wpTo9hg/6LF/3wP8ACjkpdhXp9jM0S8FzqM0qqNiwhXKDgtu4z74zW/HLC8buZ402jOGOCayrI/ZlkjdNi7sqoAArLlvorW5uPtEPzSSFtzLkFccAcUnd6RQtJS0RtecvmGKWRVUkjzAcj/PI/OrFpFtgUE56kH2rnhrFmQfkQH12jr+VaOks/wBlneNHjieQtEuMcYGSB6E5pWcd0KUGo6o2AAOlFV476CKOJrl8Fs/KvLNjrgCs6fVka3mnh+0rciXEcLKdm3PAIx6dT1zRfUSjdXNmiqyahbsq7iysRkgo3B6Y6etKdQttoO5ue+xvftj2p6Aol23Kj7Ru/wCeRx/KqggjlWJ3UMVUYz2rT0u1+1RyS7lETgKCwPzYJzVIALcNa7lM8eA0YOSOMiuqetKKRPK07sotMEmkWTg7sg+1VrmQSuNvQfrWlNbx3ABPXsRUS20Vud3Lt2zXI42YifdsjXf1wPzqJ5Gb2FNYljk0mMnFJ3eiAikiT55Nvz7Tz+FaWrALJETjLk8/gKp+Xm5S1fiWTOEz8xAGTj8Kv65aPHaRTSSb4kUbiASQSRg+9dNNNUpphytq5k3eECspw+e1SIxZVPqKpq0Jbl2IH/TNv8KsJe26IXKSSAKcIEYE8cdq5Ur6BZkkUm8HJ+YHmq94wLqFPI71Qmu4zYRzIJzfF/3ke1tmO4Ax6dD1zVuBUmd1VwShww7ihLqU1YupIzopc9uaRp4S3yOoB6BmGaoayWjt4pBGZI45AzqBnjBxkegOKof21Z8kxLkdPkH4dvSnyya0VxqDktDoCUO3y5UkyoJ2HOKytRuUtdQSScDa0O2Nj0DZ5/pUNrdR313bC2iw6OCzKuAq4Oc8fpV7UYWd41Zd8WcsCBinZJ6oFHllqU11mEnGVP0xxSpq8LKCWRTnocVbXS7JgCLaM5/2B/hS/wBkWhUkW0f4oP8ACi1LsXzU/wCUqrqsG35mAOM845qKbULR4ZFZYyu0jovJP4VJZWNrM0oeCM4bj5R/hU0unxQyxNbQIrBs5VBn86dqa6BzQT2L+j3aXWnwkOWkjRUkDfeVgMHIrM8RPuvYIv7kTMf+BED+lTXlpNHP9tsCFuB99O0o9D71kXV4b/UHl2mNtqIUP8J7/rVb6o2w0U6ikjf0awt4oVuFiTzZSW3FRkcnAHpWlVfTSDYQY7IAfqOD/KrNJnPNtydypWZ4gbFiq/35F/TJ/pWk7hNowzMxwqqMsx9AKytffNuiMjxyLKMo4wcENg+49xSW46K/eR9SK8uZbayuLi3x5sdum3Iz1b071RsNQvm1CCGaQyRTtgOVVQ3y56DuD+lXruB5NJuSInZWtVwVB+8DnA9653RA0mq2SqNwLAsEJOAD1Pp0B/KuujCLpybOmsk5yuv6sd1HHsHuetK8avw6hseop+KMVx2OEMn1NJye9NuJFt1BkyCSAq92J6Ae9JcmazRZLtI0iJwWWTOw9t3A49xR5Fcsuw5kVuozVaS3Z7lGwPLQdKtjkZHSjFFhEEsC+Wdi/N2pts7QWyxOMuoxnNWaMA9qLAY19K9jPHclGMbIYywBO05z+v8ASoX12IkFJGwTyMHgVrXsMkyokfA3ZPpUywoMfLzVLl6o0jKKWquYI15AW5Yrj0PFDa+h+4WGcdQa1JGC6nCHGUwQAPwrSCwH+HFPlp9h80P5Tl/7eyMbyCO3OK2vDcpvdXa6KFYhEEDtn5iDk4z/AJ5p88So7tEOG5/Gn6DFIkrq53Hy3IHXHIrago+0VlYmcotaImjlxFgfeyR+tRnJOT1pzxiOSRRnAc/zpKyq6zfqZLYSnRAGWMH++vH/AAIUlJg7kZRllYEfnSpr316ob2KniSVrHVYrja214yjNz8p357eorNGvRlgN/HOc5x7Vv64r3MpjXg7VBP15qGO3RUUFRkDmtsRyuo+ZGkJRUdUYra7GFyHO7HTBxmmHXhj7xHuATW/5Ef8AcFUcAamdoyqryPzrC1P+UtTh/KZyeIFCnfnPbrVzSZ3vbqW52kRCMRhiCNxzn9P61dlCyDGwAe1JYwPF5u8YDNkc0WitkTJxa0RJcq7wOsf3iMCmwWypEquoLAcmrFFSZlNUaC8MuP3ZGMZqSeXzcADAFWCARgimiNRyFosFxLYhRtY4PUZpPO2bkZd3X8aaiS3wd7RY3RCV3s+AxHUDAP50y0AuSyqD5iEq8Y5ZSOxx/OiybHZoIVHmEqoA9qi1a/GnWomKs2WC8DOKulcqQpK5HUdq5bWLXWfszvdTpJApGVjOPxxjI/OtKcFKWpUIqUtS/pGtpfXIt18wkqzbn254PqvH+RTdZjVNRgcAAyqAx9cN/wDXrM8OxbdXGEKj7wRSdqYU8nPqcVsaype+s12nYAcnHGSR/hV1oqM9DppJKuuU1dMkASaInBSUkfQ8/wBTV6se1bE8yhWd2ZQqKMscLk//AK6uRTEsyYdHQ4ZHGCPTj096yuY1lapL1M50vPt0V3HJbh4htUfNjBznt3z+gqHU7O61K5M00sCso+QgMcdfb1NaOEHqAOnU0NtQZVzwM/Kx/Lmj2U73uaqhNapkMMmoQWq2yXMJgXJCFT97sc1k6Zos+nagl1FPGMKVcc/OD1/p+VbQABwxJJHU/wCfenEKO5/OqUaiTV9ynSqNtuRWkW5ck7o+ewZvy6fWkU3SYK7CRnq7YPp2+lTEru6t/wB9Gpo/L2EszE/71T7Kfcj6vLuZ18t5dvG4CBoydp3HPUEduoxS3Zv7zYZTCSPvAsSPwBHTP41akZAw6/nTwB6njnlqHSk92P2EnuypHbPFH+7EfmKV8v8AeuAoHUdO59av2tx9rt0nOcuOc+o4P6ioVOERgzDp37VUtZ3g021WNlVpZnUuwyAAzEnHrxTUZJWbM6lOUUk2a1FUEllPyrdEsCPvRD9Rjp/hVmwna5tI5XADHIbHTIJBx+VJamTi1uTUU7FGKdiSF4I3kV2GSvSpKdikYqoyxCj1JxRYYmKn08lL1NoGCCp/HFRYqxp7bLtWxnCk1tQX7xEvYrFvMZnIxuYn9arfb7Y42y7gehVSR+YHtRe8abdEdfKk/kaqWzs21EaNUCgDePTjHFTUi3OVu7NKdNzjdFo39sFDNLtU92UgD65HHWrS/eTHOWAH51lNNG0Llm52kHPK+n0q/pnNpYk9dsX9KVOLU1fuOpTcFqXL9t1/KR6KKgq3qK7bjH+z/U1WxV1/4jMktBtMSBEdnA+ZupNSKQwypDD1BzS4rGxQ3aB2FGKdijFFhDaKhv5mtrSSVAC4wFz0ySAM/nVbzZS5UXW5lPIVBg9OnHTj9aT0KUW9i1dzC2tpJSCdo4AOCSeAPzNUzA22NsKJgSZCZXYN6Dp2IqK5uJJ9Null2s8UyLuAwGBZSOPxq8UUn5sk+pNPkk9nY1p0pSukVUl1BLiaTMOJOSqsVXOMdAOn6+9R6e+o2Ny9zEYlmdSCcnuc+n0/Cr5/3mHpjnFI/wAq8O2AM/Kxpezndu5p7CXRlZzcyEkhQSf75xj06VHLFdPbyRrIiswKglmI2njpjrjNW1G1huJJwOTS7UA7/nR7Ke9w+ry7mRpml3Gn3jzrLBh02lMuc9PX6VduY724IH2mFY1bcse0kZB4J/CpywB4Zh/wKpo/LC53MD9aqUakndspU6ilzJ6mfbwXdrfi7ilgMpG18ggEenT6fiKeI7l9Ra8lkg3EbcAtyvp0+tTuyBucn3zTwgIx1GO56D0qfZSve4nRnJ3bEz7H8qDzjIPrSbxS7hXSdQjltpA3cnpnimu3sfyp28VHI4Ck+gzQBG5FIsrAFQxAbqPWmgI0K58wyHkt5hwfwpCqhS3zfKOzHn9aAJcBkznkcj61K7KAqA8MePpj/IqmhkB2mVsMu7oDjntVliywby4JRc4KigB24bkA9c/lWbOzxWlrCYZvMimdjiJiCp3EEED3FaQYEhh36U/eRwvA+pqZXSujKom7Nbox3vS0wZre4Khcf6puua0NIvIoNOhScusnzEgxtnqT6elTmRgCTyMZxuNRgs6hsjkZ28/zzWTdR9DGaqTVmi02p2zKdow/OMhgOO3T3qs+p7ScFCAM8Ix/p1pCp9B+JP8AjTWJQqcLgnGMnj9aUvaSexm6c30LMOpRbGEq8/3lVsjAzjGOfwqvZ6jCL65+3R7z0hzHlVXJyOnfg570NKU6Lu/4Fg0G7k/hjYcf3+/51MlUkrWD2U10H2mpRSAxx2/lRRqdhw3zfNgDpx9Owra0W3kuneQvEIwhTeucZIBxgjNYS3EzdcqP97Of1p3nszADIB6/NmtYSqRlzWD2MrWaLmv7bYXVu5PmSxuUCqSGBBxyK5qG9MfWKf8ACJv8K13dvMIGHAGOWI9KiaSRWP7tMAZ++fXFHNUu3Y0hGpDZGWt6wtmj8qfJVh/qm75rpdDQX1vb20bESJEm/cpG0ADJ5qkwK7ATyTgkGpMEdHI/HrT5ql07bBOM6mjRt6zbTW0glEkJjYBQzkgAgdMDnn+tY5vrKSVBeSTJbiMyMqQsfMYHhDkdP50zzHVgm8kNk5z0oWUuDxzkj73p3qZyqSlexHspLZDl1LTv7Xiba6QmMrIIUxuP8OeO3PPanTaig/1bIRgHJDZOfbFQTNtUHqM8nPQVH58OeSv4P/8AXqFGaVrB7Kb6FyDUoTHJ5xIcqDFtRsZ9G44p638BHzFgwGSAjHtn05qik28ZQAAHrk81IJm+nvmko1F0F7KfYNYuoZtPlWASsxKgL5bZOCD6elZTXTkRg29wdpyw8lvT6VrxzOxOT04+8aXzXBPJbn+8RVqVRL4TWPtI3tEy7UyTWdzAsM/mSzIygxMAFG3JJPbg1qZkPPmJ/wB8n/GkMzg/MGKkfwknBo88f3JP++a1je12bU00rvdjGWR5SGYEBQcbSPX3oWNSxR05GGBBPI/OlaRWOdsqnGMqKailpC2+UDbjkgE81RoSPEu0gK3J6bjj+dNViC6/MQrYGfTFO2/9NZPzH+FNwqA4ycnJJPWgBjkUiysoKhiA3UetOZkKY2nf/e3cflTc9OAMDHA60AMijWWLexJfr1PX0pz7AMKnyk8MZCOP8ilZYyDlFJPfHNRyJGlqA0AJU9QAeM0AO3fSjNFFMQZP+TRIv+jF++SMUUUAQIfl/L+VDn9230NFFAApxIv+5UjnMbA4+6aKKAFhOfLBHHH8qkc4cgcD0zRRQA3OePWmQsWhQnHSiigB+TUczHCe7iiigCS5HlMyr2XPNVp5DFFlQMjAoooAri6k/wBn8quRSFo1Y4yR2oooAr3U7xy5TA49OtVXuZXZwW6JnjjvRRTAeJ5Dgl2OCMfMav8Ak/8ATWX/AL6oopARDe1wEMr4AbnjPb2qS1VmiyZHzubofeiigCQoVViHfgZ5OaY55Ucd6KKADNNmcpGWXGciiigCPz5FBO4cewqwjbkDYGSMmiigCU8RIRwTjJyeabk0UUAJI5VGIA4HpVP7bJ/dT8jRRQAfbZPRf1/xqxBIZYWdgAQ2OKKKAEz8zfWlBoooAXOKVvnQq3Q0UUAf/9k=',
      solids: [
        [0, 444, 220, 156, 'ground'], [220, 500, 520, 100, 'ground'], [740, 444, 220, 156, 'ground'],        // plateaus (start areas) + valley floor
        [300, 380, 120, 26, 'plat'], [540, 380, 120, 26, 'plat'],                                                 // low ledges over the valley
        [410, 290, 140, 26, 'plat'],                                                                              // high centre ledge
        [95, 335, 110, 26, 'plat'], [755, 335, 110, 26, 'plat'],                                                  // high ledges over the start plateaus
        [222, 360, 50, 22, 'plat'], [688, 360, 50, 22, 'plat'],                                                   // small stepping stones
        [455, 452, 50, 48, 'bunker'], [232, 464, 36, 36, 'crate'], [692, 464, 36, 36, 'crate']                  // boulders = solid cover
      ]
    }    ,
    desert: {
      name: 'DESERT RUINS', blurb: 'Sunset sands, sandstone ledges and a collapsed wall at the centre.', spawnY: 440, preview: 'data:image/jpeg;base64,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',
      solids: [
        [0, 500, 960, 100, 'ground'], [0, 470, 140, 30, 'ground'], [820, 470, 140, 30, 'ground'],               // sand floor + ruined foundations (start areas)
        [110, 355, 60, 20, 'plat'], [790, 355, 60, 20, 'plat'],                                                    // broken lintels over the foundations
        [200, 400, 140, 24, 'plat'], [620, 400, 140, 24, 'plat'],                                                  // low sandstone ledges
        [350, 320, 100, 24, 'plat'], [510, 320, 100, 24, 'plat'],                                                  // middle ledges (reached from the low ledges)
        [430, 240, 100, 24, 'plat'],                                                                               // high ledge above the centre
        [440, 440, 80, 60, 'bunker'], [380, 464, 36, 36, 'crate'], [544, 464, 36, 36, 'crate']                    // collapsed wall + wooden crates = cover
      ]
    }
    ,
    bunker: {
      name: 'UNDERGROUND BUNKER', blurb: 'Concrete military bunker: steel catwalks, storage rooms and a blast door.', spawnY: 400, preview: 'data:image/jpeg;base64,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',
      // [left, top, width, height, kind, style]. Docks + steps (ground), catwalks / slabs (plat), central barricade, crates + sandbags. Mirror-symmetric about x = 480.
      // Rules kept: steps <= 56, every ledge <= 120 above where it is reached from, >= 58 clear height under each ledge, no gap between ledges narrower than the body unless it is a wall.
      solids: [
        [0, 500, 960, 100, 'ground'],
        [0, 440, 110, 60, 'ground'], [850, 440, 110, 60, 'ground'], [110, 470, 40, 30, 'ground'], [810, 470, 40, 30, 'ground'],   // loading docks + concrete steps (start areas)
        [108, 340, 40, 16, 'plat', 'broken'], [812, 340, 40, 16, 'plat', 'broken'],                                                // broken concrete lintels over the docks
        [190, 390, 140, 16, 'plat', 'steel'], [630, 390, 140, 16, 'plat', 'steel'],                                                // low steel walkways above the storage rooms
        [345, 316, 100, 16, 'plat', 'steel'], [515, 316, 100, 16, 'plat', 'steel'],                                                // upper steel walkways
        [405, 230, 150, 18, 'plat', 'slab'],                                                                                       // reinforced concrete slab over the hall
        [430, 452, 100, 48, 'bunker'], [394, 464, 36, 36, 'crate', 'ammo'], [530, 464, 36, 36, 'crate', 'stores'],                // concrete barricade + military crates
        [250, 480, 60, 20, 'crate', 'bags'], [650, 480, 60, 20, 'crate', 'bags']                                                  // sandbag piles
      ]
    }
    ,
    frozen: {
      name: 'FROZEN OUTPOST', blurb: 'Snowy mountains, an igloo and icy ledges around a frozen rock.', spawnY: 400, preview: 'data:image/jpeg;base64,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',
      // Snow-covered ground with frozen-rock start docks, icy ledges, wooden-braced ledges and a frozen boulder at the centre. Same navigation rules as the Bunker layout.
      solids: [
        [0, 500, 960, 100, 'ground'],
        [0, 440, 120, 60, 'ground'], [840, 440, 120, 60, 'ground'], [120, 470, 44, 30, 'ground'], [796, 470, 44, 30, 'ground'],       // frozen-rock start docks + steps
        [60, 336, 110, 16, 'plat', 'wood'], [790, 336, 110, 16, 'plat', 'wood'],                                                       // braced wooden lookouts over the docks
        [190, 392, 130, 16, 'plat', 'ice'], [640, 392, 130, 16, 'plat', 'ice'],                                                        // low icy ledges
        [340, 318, 100, 16, 'plat', 'wood'], [520, 318, 100, 16, 'plat', 'wood'],                                                      // middle wooden ledges
        [400, 226, 160, 18, 'plat', 'ice'],                                                                                            // high ice shelf above the centre
        [440, 452, 80, 48, 'bunker'], [380, 464, 36, 36, 'crate'], [544, 464, 36, 36, 'crate'],                                      // frozen boulder + supply crates = cover
        [250, 480, 60, 20, 'crate', 'bags'], [650, 480, 60, 20, 'crate', 'bags']                                                      // snow drifts
      ]
    }
    ,
    school: {
      name: 'ABANDONED SCHOOL', blurb: 'A deserted school: broken classroom floors, concrete slabs and a collapsed wall.', spawnY: 410, preview: 'data:image/jpeg;base64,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',
      // Broken classroom floors + concrete slabs around a collapsed wall. Mirror-symmetric; same navigation rules as the other maps.
      solids: [
        [0, 500, 960, 100, 'ground'],
        [0, 452, 90, 48, 'ground'], [870, 452, 90, 48, 'ground'], [90, 476, 36, 24, 'ground'], [834, 476, 36, 24, 'ground'],             // classroom floor remnants + stair steps (start areas)
        [60, 316, 130, 16, 'plat', 'floor'], [770, 316, 130, 16, 'plat', 'floor'],                                                     // upper classroom floors over the start areas
        [150, 400, 150, 16, 'plat', 'slab'], [660, 400, 150, 16, 'plat', 'slab'],                                                      // low concrete slabs
        [330, 336, 120, 16, 'plat', 'slab'], [510, 336, 120, 16, 'plat', 'slab'],                                                      // landing slabs
        [395, 250, 170, 16, 'plat', 'floor'],                                                                                          // top classroom floor
        [430, 444, 100, 56, 'bunker'], [380, 464, 36, 36, 'crate'], [544, 464, 36, 36, 'crate'],                                     // collapsed wall + old desks
        [230, 480, 60, 20, 'crate', 'bags'], [670, 480, 60, 20, 'crate', 'bags']                                                      // rubble piles
      ]
    }
    ,
    hospital: {
      name: 'ABANDONED HOSPITAL', blurb: 'Pale corridors, a wrecked reception counter and broken walkways.', spawnY: 408, preview: 'data:image/jpeg;base64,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',
      solids: [
        [0, 500, 960, 100, 'ground'],
        [0, 448, 100, 52, 'ground'], [860, 448, 100, 52, 'ground'], [100, 474, 34, 26, 'ground'], [826, 474, 34, 26, 'ground'],       // ward floor sections + steps (start areas)
        [30, 328, 90, 14, 'plat', 'broken'], [840, 328, 90, 14, 'plat', 'broken'],                                                     // broken walkways over the wards
        [130, 404, 120, 14, 'plat', 'walk'], [710, 404, 120, 14, 'plat', 'walk'],                                                      // low corridor walkways
        [290, 350, 100, 14, 'plat', 'walk'], [570, 350, 100, 14, 'plat', 'walk'],                                                      // middle walkways
        [350, 270, 260, 14, 'plat', 'floor'],                                                                                          // upper corridor
        [415, 456, 130, 44, 'bunker'], [350, 464, 36, 36, 'crate'], [574, 464, 36, 36, 'crate']                                      // reception counter + supply boxes
      ]
    }
    ,
    factory: {
      name: 'ABANDONED FACTORY', blurb: 'Steel gantries, broken conveyors and rusting machinery.', spawnY: 410, preview: 'data:image/jpeg;base64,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',
      solids: [
        [0, 500, 960, 100, 'ground'],
        [0, 452, 120, 48, 'ground'], [840, 452, 120, 48, 'ground'], [120, 476, 30, 24, 'ground'], [810, 476, 30, 24, 'ground'],       // concrete pads + steps (start areas)
        [90, 330, 120, 14, 'plat', 'steel'], [750, 330, 120, 14, 'plat', 'steel'],                                                     // steel gantries over the pads
        [190, 420, 170, 14, 'plat', 'belt'], [600, 420, 170, 14, 'plat', 'belt'],                                                      // broken conveyor belts
        [345, 340, 110, 14, 'plat', 'steel'], [505, 340, 110, 14, 'plat', 'steel'],                                                    // mezzanine decks
        [380, 250, 200, 14, 'plat', 'catwalk'],                                                                                        // top catwalk
        [430, 448, 100, 52, 'bunker'], [370, 464, 36, 36, 'crate'], [554, 464, 36, 36, 'crate'],                                     // machine housing + barrels
        [240, 480, 60, 20, 'crate', 'bags'], [660, 480, 60, 20, 'crate', 'bags']                                                      // scrap piles
      ]
    }
  };
  const SKINS = [
    { id: 'default', name: 'Field Green', lvl: 1, M: [0x3d5535, 0xa9c06f, 0x4d6b3d], F: [0x3d5535, 0xd9b45a, 0x4d6b3d] },
    { id: 'inferno', name: 'Inferno',   lvl: 2, M: [0xd6261f, 0xffd23b, 0x4a1010], F: [0xb81f6b, 0xffd23b, 0x3a0f2b] },
    { id: 'toxic',   name: 'Toxic',     lvl: 3, M: [0x1f9e4a, 0xc8ff3b, 0x0f3a1c], F: [0x0f8f8f, 0xc8ff3b, 0x0f3a3a] }
  ];
  const level = () => xpLevel(S.xp);   // one player level for every mode (Play vs Robot and Online)
  const skinIdx = () => { const i = SKINS.findIndex((k) => k.id === S.skin); return i >= 0 && level() >= SKINS[i].lvl ? i : 0; };
  const gl = () => (S.gender === 'female' ? 'F' : 'M');
  const P = { health: 100, accel: 1800, airAccel: 1200, drag: 1500, maxSpeed: 260, jump: 620, gravity: 1300 };

  // ---- Saved settings (localStorage only; no accounts) ----
  const SKEY = 'bulletrift.settings.v1';
  const S = { showIntro: true, name: '', gender: 'male', weapon: 'pistol', sound: true, skin: 'default', map: 'neon', difficulty: 'normal', look: null, rocketMaps: {}, myVol: 1, enemyVol: 0.5, damageVol: 0.8, musicVol: 0.5, uiVol: 0.5, xp: 0, xpMs: 0, xpv: 2, rw: [], stats: { matches: 0, wins: 0, losses: 0, sniperWins: 0 } };
  try {
    const j = JSON.parse(localStorage.getItem(SKEY) || 'null');
    if (j && typeof j === 'object') {
      if (typeof j.name === 'string') S.name = j.name.slice(0, 12);
      if (j.gender === 'female') S.gender = 'female';
      if (WEAPONS[j.weapon]) S.weapon = j.weapon;
      if (j.sound === false) S.sound = false;
      if (j.showIntro === false) S.showIntro = false;
      if (typeof j.skin === 'string') S.skin = j.skin;
      if (typeof j.difficulty === 'string' && DIFF_KEYS.includes(j.difficulty)) S.difficulty = j.difficulty;
      if (j.look && typeof j.look === 'object') S.look = j.look;     // checked against the outfit list below
      if (typeof j.myVol === 'number' && isFinite(j.myVol)) S.myVol = Math.min(1, Math.max(0, j.myVol));
      if (typeof j.enemyVol === 'number' && isFinite(j.enemyVol)) S.enemyVol = Math.min(1, Math.max(0, j.enemyVol));
      if (typeof j.damageVol === 'number' && isFinite(j.damageVol)) S.damageVol = Math.min(1, Math.max(0, j.damageVol));
      if (typeof j.musicVol === 'number' && isFinite(j.musicVol)) S.musicVol = Math.min(1, Math.max(0, j.musicVol));
      if (typeof j.uiVol === 'number' && isFinite(j.uiVol)) S.uiVol = Math.min(1, Math.max(0, j.uiVol));
      if (j.map === 'nature' || j.map === 'desert' || j.map === 'bunker' || j.map === 'frozen' || j.map === 'school' || j.map === 'hospital' || j.map === 'factory') S.map = j.map;
      if (j.rocketMaps && typeof j.rocketMaps === 'object') for (const m of Object.keys(MAPS)) if (j.rocketMaps[m] === true) S.rocketMaps[m] = true;   // maps where IMPOSSIBLE was beaten
      if (Number.isFinite(+j.xp) && +j.xp >= 0) S.xp = Math.min(1e12, Math.floor(+j.xp));          // player XP (levels are unlimited)
      if (j.xpv !== 2) { const oldL = 1 + Math.floor(S.xp / 50), winL = 1 + Math.floor((j.stats && +j.stats.wins || 0) / 3); S.xp = Math.min(1e9, 4 * (Math.max(oldL, winL) - 1) ** 2 + 76 * (Math.max(oldL, winL) - 1)); S.xpMs = 0; }   // one-time move from the old systems: nobody loses a level
      if (Array.isArray(j.rw)) S.rw = j.rw.filter((x) => typeof x === 'string').slice(0, 5000);   // unlocked reward bundles
      if (Number.isFinite(+j.xpMs) && +j.xpMs >= 0) S.xpMs = Math.min(59999, Math.floor(+j.xpMs));   // the part of the current minute already played
      if (j.stats && typeof j.stats === 'object') for (const k of Object.keys(S.stats)) { const n = Number(j.stats[k]); if (isFinite(n) && n >= 0) S.stats[k] = Math.floor(n); }
    }
  } catch (e) { /* ignore */ }
  const save = () => { try { localStorage.setItem(SKEY, JSON.stringify(S)); } catch (e) { /* ignore */ } };
  // ---- Player level / XP. 1 XP for every minute of LIVE match time (fight phase only: not menus, weapon screen, pause, or while a player is disconnected).
  // Level n needs (n - 1) x 50 XP in total: LEVEL 1 = 0-49 XP, LEVEL 2 starts at 50 XP, LEVEL 3 at 100 XP, ... The partial minute is saved too, so a refresh never loses or repeats XP.
  // (This is separate from the older "a skin level every 3 wins", which still decides the skin unlocks.)
  // New curve (unlimited): going from level n to n+1 takes 80 + 8 x (n - 1) XP  (80, 88, 96 ...). Total XP to REACH level L is 4m^2 + 76m with m = L - 1.
  const xpTotal = (m) => 4 * m * m + 76 * m, xpNeed = (lv) => 80 + 8 * (lv - 1);
  const xpLevel = (xp) => { let m = Math.max(0, Math.floor((-76 + Math.sqrt(5776 + 16 * Math.max(0, xp))) / 8)); while (xpTotal(m + 1) <= xp) m++; while (m > 0 && xpTotal(m) > xp) m--; return m + 1; };
  // XP for a COMPLETED match (one round of the best-of-3 series). Abandoned / disconnected matches never reach these calls.
  const XP_R = { done: 35, win: 30, tier: { noob: 0, easy: 3, normal: 6, hard: 10, impossible: 15 } };   // Player vs Robot
  const XP_O = { done: 40, part: 10, win: 40 };                                                                      // Online 1v1 (slightly more)
  const XPS = {
    dirty: false, since: 0, last: 0,
    tick() { /* XP is now earned per COMPLETED match (see reward); nothing is counted while playing */ },
    flush() { this.since = 0; if (this.dirty) { this.dirty = false; save(); } },
    add(n) { const before = xpLevel(S.xp); S.xp += n; this.dirty = false; this.since = 0; save(); this.paint(); const after = xpLevel(S.xp); if (after > before) this.levelUp(after); return [before, after]; },
    done: {},                                               // match ids already paid in this page session (a restart / double trigger can never pay twice)
    reward(id, parts) {                                     // parts: [[label, xp], ...]; returns the summary or null when this match was already paid
      if (this.done[id]) return null; this.done[id] = true;
      const total = parts.reduce((a, p) => a + p[1], 0), xp0 = S.xp, [l0, l1] = this.add(total);
      const got = [];
      for (let L = l0 + 1; L <= l1; L++) for (const r of rewardsAt(L)) { if (!S.rw.includes(r.id)) { S.rw.push(r.id); got.push(r); } }
      if (got.length) save();
      return { parts, total, xp0, xp1: S.xp, l0, l1, got };
    },
    hide() { const e = document.getElementById('xpsum'); if (e) e.remove(); },   // only the panel disappears; XP, level and saved progress are untouched
    banner(title, sub) {                                    // big special notification (Rocket Launcher unlock); never blocks input
      const ui = document.getElementById('ui'); if (!ui) return; const old = document.getElementById('rkban'); if (old) old.remove();
      if (!document.getElementById('rkbancss')) { const st = document.createElement('style'); st.id = 'rkbancss';
        st.textContent = '#rkban{position:absolute;left:50%;top:12%;transform:translateX(-50%);z-index:50;width:min(88%,360px);box-sizing:border-box;text-align:center;padding:10px 14px;background:rgba(40,12,8,.95);border:3px solid #ff8a1f;border-radius:12px;box-shadow:0 0 22px rgba(255,138,31,.7);font-family:Arial Black,Arial,sans-serif;pointer-events:none;animation:xsin2 .4s ease-out}#rkban b{display:block;color:#ffe14a;font-size:18px;letter-spacing:2px}#rkban span{display:block;margin-top:4px;color:#ffd9b0;font-size:11px;line-height:1.35}@keyframes xsin2{from{opacity:0;transform:translate(-50%,-14px) scale(.9)}to{opacity:1;transform:translate(-50%,0) scale(1)}}@media (max-height:480px){#rkban{padding:5px 10px}#rkban b{font-size:13px}#rkban span{font-size:9px}}';
        document.head.appendChild(st); }
      const d = document.createElement('div'); d.id = 'rkban'; const b = document.createElement('b'); b.textContent = title; const sp = document.createElement('span'); sp.textContent = sub; d.append(b, sp); ui.appendChild(d);
      try { AUD.sfx('victory'); } catch (e) { /* ignore */ } setTimeout(() => { if (d.parentNode) d.remove(); }, 7000);
    },
    summary(r, host) {                                      // attractive XP card shown after a completed match; never blocks input
      if (!r) return; const ui = host || document.getElementById('ui'); if (!ui) return;
      const old = document.getElementById('xpsum'); if (old) old.remove();
      if (!document.getElementById('xpsumcss')) { const st = document.createElement('style'); st.id = 'xpsumcss';
        st.textContent = '#xpsum{position:absolute;left:50%;bottom:4%;transform:translateX(-50%);z-index:45;width:min(86%,320px);box-sizing:border-box;padding:8px 12px 10px;background:rgba(10,12,40,.95);border:3px solid #27e8ff;border-radius:12px;box-shadow:0 0 18px rgba(39,232,255,.45);font-family:Arial Black,Arial,sans-serif;color:#dbe6ff;pointer-events:none;animation:xsin .35s ease-out}' +
          '#xpsum h4{margin:0 0 4px;font-size:13px;letter-spacing:2px;color:#ff8a1f;text-align:center}#xpsum .ln{display:flex;justify-content:space-between;font-size:12px;line-height:1.5}#xpsum .ln b{color:#27e8ff}' +
          '#xpsum .tot{display:flex;justify-content:space-between;margin-top:4px;padding-top:4px;border-top:1px solid #27e8ff;font-size:15px;color:#fff}#xpsum .bar{height:10px;margin-top:6px;border-radius:6px;background:#05071a;border:1px solid #27e8ff;overflow:hidden}' +
          '#xpsum .bar i{display:block;height:100%;background:linear-gradient(90deg,#27e8ff,#ff8a1f);transition:width 1.1s ease-out}#xpsum .lv{display:flex;justify-content:space-between;font-size:11px;margin-top:3px}#xpsum .up{margin-top:5px;text-align:center;font-size:13px;color:#ffe14a}#xpsum .rw{margin-top:3px;text-align:center;font-size:11px;color:#7dff9b}' +
          '@keyframes xsin{from{opacity:0;transform:translate(-50%,16px)}to{opacity:1;transform:translate(-50%,0)}}@media (max-height:480px){#xpsum{padding:3px 10px 4px;bottom:1%;width:min(56%,280px)}#xpsum h4{display:none}#xpsum .ln{font-size:9px;line-height:1.2}#xpsum .tot{font-size:11px;margin-top:2px;padding-top:2px}#xpsum .bar{height:6px;margin-top:2px}#xpsum .lv{font-size:9px;margin-top:1px}#xpsum .up{font-size:10px;margin-top:2px}#xpsum .rw{font-size:8px;margin-top:1px}}';
        document.head.appendChild(st); }
      const d = document.createElement('div'); d.id = 'xpsum';
      const lv = r.l1, from = xpTotal(lv - 1), need = xpNeed(lv), pct0 = Math.max(0, Math.min(100, Math.round((r.xp0 - xpTotal(r.l0 - 1)) / xpNeed(r.l0) * 100)));
      d.innerHTML = '<h4>MATCH REWARD</h4>' + r.parts.map((p) => '<div class="ln"><span>' + p[0] + '</span><b>+' + p[1] + ' XP</b></div>').join('') +
        '<div class="tot"><span>TOTAL</span><span>+' + r.total + ' XP</span></div><div class="bar"><i style="width:' + (r.l1 > r.l0 ? 0 : pct0) + '%"></i></div>' +
        '<div class="lv"><span>LEVEL ' + lv + '</span><span>' + (S.xp - from) + ' / ' + need + ' XP to LEVEL ' + (lv + 1) + '</span></div>' +
        (r.l1 > r.l0 ? '<div class="up">LEVEL UP! \u2192 LEVEL ' + r.l1 + '</div>' : '') + r.got.map((g) => '<div class="rw">NEW REWARD: ' + g.name + '</div>').join('');
      ui.appendChild(d);
      const bar = d.querySelector('.bar i'), pct = Math.max(0, Math.min(100, Math.round((S.xp - from) / need * 100)));
      setTimeout(() => { bar.style.width = pct + '%'; }, 60);
      setTimeout(() => { if (d.parentNode) d.remove(); }, 9000);
    },
    paint() {                                               // the PLAYER LEVEL card in the lobby (created once, updated in place)
      const lobby = document.getElementById('lobby'); if (!lobby) return;
      let el = document.getElementById('plv');
      if (!el) {
        const st = document.createElement('style');
        st.textContent = '#plv{position:absolute;left:2%;top:calc(2% + 52px);width:min(34%,190px);box-sizing:border-box;padding:6px 10px 8px;background:rgba(10,12,40,.92);border:2px solid #27e8ff;border-radius:12px;color:#fff;font:bold 12px Arial,sans-serif;pointer-events:none;z-index:2}' +
          '#plv .t{display:block;color:#27e8ff;font-size:10px;letter-spacing:1px;white-space:nowrap}#plv .r{display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin:1px 0 4px;white-space:nowrap}#plv .n{color:#ff8a1f;font:900 14px Arial Black,Arial,sans-serif}' +
          '#plv .x{font-size:11px;color:#dbe6ff}#plv .b{height:8px;border-radius:5px;background:#05071a;border:1px solid #27e8ff;overflow:hidden}#plv .b i{display:block;height:100%;width:0;background:linear-gradient(90deg,#27e8ff,#ff8a1f);transition:width .4s}' +
          '#lvlup{position:absolute;left:50%;top:14%;transform:translateX(-50%);z-index:40;pointer-events:none;text-align:center;padding:8px 22px;background:rgba(10,12,40,.94);border:3px solid #ff8a1f;border-radius:14px;box-shadow:0 0 18px rgba(255,138,31,.7);animation:lvup 3.4s ease-out forwards}' +
          '#lvlup b{display:block;color:#ff8a1f;font:900 12px Arial Black,Arial,sans-serif;letter-spacing:2px}#lvlup span{color:#27e8ff;font:900 22px Arial Black,Arial,sans-serif}' +
          '@keyframes lvup{0%{opacity:0;transform:translate(-50%,-14px) scale(.9)}10%{opacity:1;transform:translate(-50%,0) scale(1.04)}16%{transform:translate(-50%,0) scale(1)}82%{opacity:1}100%{opacity:0}}' +
          '@media (max-height:480px){#plv{top:calc(2% + 49px);padding:3px 8px 5px;width:min(30%,150px)}#plv .t{font-size:9px}#plv .n{font-size:12px}#plv .x{font-size:10px}#plv .r{margin:0 0 3px}#plv .b{height:6px}}';
        document.head.appendChild(st);
        el = document.createElement('div'); el.id = 'plv'; el.innerHTML = '<b class="t">PLAYER LEVEL</b><div class="r"><span class="n"></span><span class="x"></span></div><div class="b"><i></i></div>';
        const chip = document.getElementById('btnProfile'); if (chip && chip.parentNode === lobby) chip.insertAdjacentElement('afterend', el); else lobby.appendChild(el);
      }
      const lv = xpLevel(S.xp), from = xpTotal(lv - 1), need = xpNeed(lv);
      el.querySelector('.n').textContent = 'LEVEL ' + lv; el.querySelector('.x').textContent = 'XP: ' + (S.xp - from) + ' / ' + need; el.querySelector('.b i').style.width = Math.round((S.xp - from) / need * 100) + '%';
    },
    levelUp(lv) {                                           // small banner that never blocks input; the sound is skipped during a live fight
      const ui = document.getElementById('ui'); if (!ui) return;
      const old = document.getElementById('lvlup'); if (old) old.remove();
      const d = document.createElement('div'); d.id = 'lvlup'; d.innerHTML = '<b>LEVEL UP!</b><span>LEVEL ' + lv + '</span>'; ui.appendChild(d); setTimeout(() => { if (d.parentNode) d.remove(); }, 3500);
      try { if (!document.body.classList.contains('ingame') || BR.over) AUD.sfx('click', null, 'ui'); } catch (e) { /* ignore */ }
    }
  };
  window.addEventListener('pagehide', () => XPS.flush());
  document.addEventListener('visibilitychange', () => { if (document.hidden) XPS.flush(); });
  // ---- Rocket Launcher achievement: beat the robot on IMPOSSIBLE on EVERY map to unlock it for yourself (Play vs Robot and 1v1) ----
  const MAP_IDS = Object.keys(MAPS), ROCKET_NEED = 4;   // any 4 DIFFERENT maps out of all 8 count; progress is saved per map in S.rocketMaps
  const rocketDone = () => Math.min(ROCKET_NEED, MAP_IDS.filter((m) => S.rocketMaps[m] === true).length);
  const rocketUnlocked = () => MAP_IDS.filter((m) => S.rocketMaps[m] === true).length >= ROCKET_NEED;
  const isLocked = (k) => k === 'rocket' && !rocketUnlocked();
  const lockText = () => 'LOCKED - win on IMPOSSIBLE on ' + ROCKET_NEED + ' different maps (' + rocketDone() + '/' + ROCKET_NEED + ')';
  if (S.weapon === 'rocket' && !rocketUnlocked()) S.weapon = 'pistol';

  // ---- Tiny synthesized sound effects ----
  let ac = null;
  function beep(f, d, type, v) {
    if (!S.sound) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
      o.type = type; o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(40, f * 0.5), t + d);
      g.gain.setValueAtTime(v || 0.06, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(g); g.connect(ac.destination); o.start(); o.stop(t + d);
    } catch (e) { /* ignore */ }
  }
  const SFX = { pistol: [520, 0.08, 'square'], rifle: [420, 0.06, 'sawtooth'], shotgun: [170, 0.16, 'sawtooth'], sniper: [260, 0.22, 'square'], rocket: [110, 0.3, 'sawtooth'], laser: [900, 0.07, 'sine'], flame: [140, 0.05, 'sawtooth'], viper: [480, 0.04, 'square'] };

  // =====================  MANUAL AUDIO SYSTEM  =====================
  // Put your own .ogg files in  assets/audio/  (next to index.html) using EXACTLY these names. Nothing is downloaded or generated.
  // Any file that is missing is simply skipped (the game keeps working; the old built-in beeps remain as the fallback for shots, hits and clicks).
  const AUDIO_DIR = 'assets/audio/';
  // Exactly the 11 files in assets/audio/ (nothing else is requested, so there are no 404s for files that do not exist).
  // Events with no file of their own (generic shot, generic hit, jump, landing, match music) use the old built-in beeps or stay silent.
  const AUDIO_FILES = {
    lobby: 'lobby_music.ogg', victory: 'victory_sting.ogg', defeat: 'defeat_sting.ogg', reload: 'reload.ogg', click: 'button_click.ogg',
    pistol: 'pistol.ogg', rifle: 'assault_rifle.ogg', shotgun: 'shotgun.ogg', sniper: 'sniper.ogg', rocket: 'rocket_launch.ogg', rocketHit: 'rocket_hit.ogg', damageF: 'damage_female.ogg', damageM: 'damage_male.ogg',
    bell: 'match_bell.ogg', countdown: 'countdown.ogg', run: 'running.ogg',
    laser: 'laser_gun.ogg', flame: 'flame_gun.ogg', viper: 'viper_smg.ogg'          // the three newer weapons (a missing file is skipped: laser / viper fall back to the built-in beep, the flame stays silent)          // optional new files: match-start bell, countdown ticks, looping run sound
  };
  const AUDIO_VOL = { music: 0.5, sfx: 0.8 };                       // 0..1, independent. Change here, or at runtime: BULLETRIFT.audio.setVolume('music', 0.3)
  const AUDIO_GAP = { shoot: 20, pistol: 60, rifle: 45, shotgun: 300, sniper: 300, rocket: 600, laser: 60, viper: 35, rocketHit: 150, reload: 250, jump: 120, landing: 150, damage: 250, damageF: 250, damageM: 250, click: 50, victory: 1500, defeat: 1500, bell: 1500, countdown: 600 };   // minimum ms between repeats (stops duplicate triggers)
  // Loudness of each effect relative to the effects volume above, so firing and voices never swamp the music (music 0.5 vs. effects 0.8 x gain).
  const AUDIO_GAIN = { shoot: 0.55, pistol: 0.5, rifle: 0.4, shotgun: 0.6, sniper: 0.55, rocket: 0.8, laser: 0.5, viper: 0.4, flame: 0.55, rocketHit: 0.9, damage: 0.6, damageF: 0.6, damageM: 0.6, reload: 0.7, jump: 0.6, landing: 0.5, click: 0.6, victory: 0.9, defeat: 0.9, bell: 0.9, countdown: 0.8, run: 0.45 };
  // Shotgun: one firing event plays shotgun.ogg twice (a two-blast arcade sequence) without touching ammo, timing or damage. Set double:false if your file already has both blasts in it.
  // Pistol + assault rifle only: every shot plays ONCE and is cut off after `max` ms (with a short fade), so a long file / long echo tail can never keep
  // playing after the shot, pile up while the fire button is held, or sound like a loop. Shorter files are untouched. 0 = no cut. Shotgun and sniper are not affected.
  const AUDIO_SHOT = { pistol: { max: 450, fade: 70 }, rifle: { max: 260, fade: 60 }, laser: { max: 450, fade: 70 }, viper: { max: 200, fade: 50 } };
  // Firing-sound loudness (final element volume, 0..1): your own shots at 100%, the robot's / an opponent's shots at 50%. Applies to pistol, assault rifle, shotgun, sniper.
  const AUDIO_FIRE_VOL = { player: 1, enemy: 0.5 };
  const AUDIO_SHOTGUN = { double: true, delay: 150, vol2: 0.85 };
  const AUD = (() => {
    AUDIO_VOL.music = S.musicVol;                                       // saved Settings value (default 50%)
    const A = { vol: AUDIO_VOL, missing: {}, want: null, cur: null, paused: false, unlocked: false, last: {}, pool: {}, music: {} };
    const MUSIC = { lobby: 1, match: 1 }, POOL = 3;
    const url = (k) => AUDIO_DIR + AUDIO_FILES[k];
    const mk = (k, music, spare) => {
      try {
        const a = new Audio(); a.preload = (music && k !== 'lobby') ? 'none' : 'auto'; a.loop = !!music;      // only the two music tracks ever loop; every effect plays once
        // missing / unreadable file: remember it once. A spare copy or a passing network hiccup (error code 1 or 2) never marks a good file as missing.
        if (!spare) a.addEventListener('error', () => { const c = a.error && a.error.code; if (c === 1 || c === 2) return; if (music && !a._healed) { a._healed = true; a._reload = true; return; }   /* music: one silent retry on the next gesture before it is ever called missing */ if (!A.missing[k]) { A.missing[k] = true; try { console.warn('[BULLETRIFT audio] cannot load ' + url(k) + ' - skipped (check the file name and that it is a real .ogg)'); } catch (e) { /* ignore */ } } });
        a.src = url(k); return a;
      } catch (e) { A.missing[k] = true; return null; }
    };
    Object.keys(AUDIO_FILES).forEach((k) => { if (MUSIC[k]) A.music[k] = mk(k, true); else { const first = mk(k, false); A.pool[k] = [first]; if ((k === 'run' || k === 'flame' || k === 'laser') && first) first.loop = true; else if (first) first.addEventListener('loadeddata', () => { while (A.pool[k].length < POOL) A.pool[k].push(mk(k, false, true)); }, { once: true }); } });   // spare copies are made (and preloaded) only after the file proves to exist   // one probe element per effect: a missing file costs one failed request, not three
    const on = () => S.sound !== false;
    const mvol = () => Math.max(0, Math.min(1, A.vol.music)), svol = () => Math.max(0, Math.min(1, A.vol.sfx));
    A.setVolume = (kind, v) => { A.vol[kind] = Math.max(0, Math.min(1, +v || 0)); if (A.cur && A.music[A.cur]) A.music[A.cur].volume = mvol(); };
    const startCur = () => {                                              // (re)start whatever music is wanted, if allowed right now
      const k = A.want; if (!k || A.missing[k] || !A.music[k]) return;
      if (!on() || A.paused || document.hidden || window.__dlIntroActive) return;     // never while the intro (and its music) is still running
      const a = A.music[k]; a.volume = mvol();
      if (a._reload) { a._reload = false; try { a.src = url(k); a.load(); } catch (e) { /* ignore */ } }
      if (!a.paused && !a.ended) { A.cur = k; return; }                    // already playing: never a second play() / second instance
      try { const p = a.play(); if (p && p.catch) p.catch((e) => { A.lastErr = e && e.name; /* NotAllowedError: blocked until the first click / key / touch - retried by the unlock handler and on canplay */ }); } catch (e) { /* ignore */ }
      A.cur = k;
    };
    const stopMusic = (except) => { Object.keys(A.music).forEach((k) => { if (k !== except && A.music[k]) { try { A.music[k].pause(); } catch (e) { /* ignore */ } } }); };
    // music('lobby' | 'match' | null): only one track ever plays; asking for the track that is already wanted does nothing
    A.musicSet = (k) => {
      if (k === A.want) { if (k) startCur(); return; }
      stopMusic(k); if (k !== 'match') A.cancelLater(); if (A.want && A.want !== k && A.music[A.want] && A.want === 'match') { try { A.music[A.want].currentTime = 0; } catch (e) { /* ignore */ } }
      A.want = k || null; if (!A.want) { A.cur = null; return; }
      startCur();
    };
    // Running sound: ONE looping element that plays only while A.run(true) keeps being called (the player is really running); A.run(false) stops it at once.
    A.run = (want) => {
      const a = A.pool.run && A.pool.run[0]; if (!a || A.missing.run) return;
      if (want && on() && !A.paused && !document.hidden) { if (a.paused) { a.loop = true; a.volume = Math.min(1, svol() * AUDIO_GAIN.run); try { const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ } } }
      else if (!a.paused) { try { a.pause(); } catch (e) { /* ignore */ } }
    };
    // Weapon-select countdown: countdown.ogg plays ONCE from its start when the 10-second countdown begins and is stopped at once by A.cd(false) (CONFIRM, timeout, leaving).
    A.cd = (want) => {
      const a = A.pool.countdown && A.pool.countdown[0]; if (!a || A.missing.countdown) return;
      if (want) { if (a.paused && !a._cdDone && on() && !A.paused && !document.hidden) { a._cdDone = true; a.loop = false; try { a.currentTime = 0; } catch (e) { /* ignore */ } a.volume = Math.min(1, svol() * AUDIO_GAIN.countdown); try { const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ } } }
      else { a._cdDone = false; if (!a.paused) { try { a.pause(); a.currentTime = 0; } catch (e) { /* ignore */ } } }
    };
    // Flame gun: ONE continuous loop per shooter ('p' = me, 'b' = the robot / opponent) that plays only while that shooter keeps firing; A.flame(key, false) stops it at once.
    A.flameEl = {};
    A.loopSnd = (wk, key, want, vol) => {                   // continuous loop for the flame stream / laser beam, one element per shooter ('p' = me, 'b' = robot / opponent)
      if (A.missing[wk] || !A.pool[wk] || !A.pool[wk][0]) return;
      const id = wk + ':' + key; let a = A.flameEl[id]; if (!a) { a = key === 'p' ? A.pool[wk][0] : mk(wk, false, true); if (!a) return; a.loop = true; A.flameEl[id] = a; }
      if (want && on() && !A.paused && !document.hidden) { if (vol !== undefined) a.volume = Math.min(1, vol * AUDIO_GAIN[wk]); if (a.paused) { a.loop = true; try { const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ } } }
      else if (!a.paused) { try { a.pause(); a.currentTime = 0; } catch (e) { /* ignore */ } }
    };
    A.flame = (key, want, vol) => A.loopSnd('flame', key, want, vol);
    A.laser = (key, want, vol) => A.loopSnd('laser', key, want, vol);
    A.flameOff = () => Object.keys(A.flameEl).forEach((id) => { const [wk, key] = id.split(':'); A.loopSnd(wk, key, false); });
    A.setPaused = (p) => { A.paused = !!p; if (A.paused) { stopMusic(); A.cancelLater(); A.stopShots(); A.flameOff(); A.run(false); A.cd(false); } else startCur(); };
    A.refresh = () => { if (!on()) { stopMusic(); A.flameOff(); A.run(false); A.cd(false); } else startCur(); };       // sound ON/OFF toggled, tab shown again, fullscreen changed ...
    // sfx(name, fallback, key): plays the file if it exists, otherwise runs fallback (old beep) if given. Returns true if the file played.
    A.sfx = (name, fallback, key, vmul, absVol) => {
      if (!on()) return false;
      const pool = A.pool[name];
      if (pool && !A.missing[name] && pool[0]) {
        const now = performance.now(), gk = name + ':' + (key || ''), gap = AUDIO_GAP[name] || 0;
        if (now - (A.last[gk] || -1e9) < gap) return true;               // duplicate trigger: swallowed (the file exists, so no fallback either)
        const rec = A.recent || (A.recent = []); while (rec.length && now - rec[0] > 120) rec.shift();
        if (rec.length >= 8) return true;                                   // many effects in one instant: extra ones are dropped so nothing gets painfully loud
        rec.push(now); A.last[gk] = now;
        let a = pool.find((e) => e && (e.paused || e.ended));
        if (!a) { if (pool.length < POOL) { a = mk(name, false, true); pool.push(a); } else a = AUDIO_SHOT[name] ? pool.reduce((o, e) => (e && e.currentTime > o.currentTime ? e : o), pool[0]) : pool[0]; }   // pistol / rifle: when every voice is busy, the OLDEST one is reused          // extra copies are made only when the same effect overlaps itself
        try {
          if (a._unl) { a._unl = false; a.muted = false; }                 // the first-click unlock pass must never mute or stop a real sound
          a.loop = false; clearTimeout(a._cut); const ctl = AUDIO_SHOT[name];
          a.volume = absVol !== undefined ? Math.min(1, absVol * (vmul || 1)) : Math.min(1, svol() * (AUDIO_GAIN[name] === undefined ? 1 : AUDIO_GAIN[name]) * (vmul || 1)); a.currentTime = 0; const p = a.play(); if (p && p.catch) p.catch(() => {});
          if (ctl && ctl.max > 0) a._cut = setTimeout(() => A.fadeOut(a, ctl.fade), ctl.max);
        } catch (e) { /* ignore */ }
        if (!A.missing[name]) return true;
      }
      if (fallback) fallback();
      return false;
    };
    A.fadeOut = (a, ms) => { const v0 = a.volume, n = 4; let i = 0; const st = () => { i++; if (i >= n) { try { a.pause(); a.currentTime = 0; } catch (e) { /* ignore */ } a.volume = v0; } else { a.volume = v0 * (1 - i / n); setTimeout(st, ms / n); } }; if (!a.paused) st(); };
    A.stopShots = () => Object.keys(AUDIO_SHOT).forEach((k) => (A.pool[k] || []).forEach((a) => { if (a) { clearTimeout(a._cut); try { a.pause(); a.currentTime = 0; } catch (e) { /* ignore */ } } }));
    A.status = () => { const o = {}; Object.keys(AUDIO_FILES).forEach((k) => { o[AUDIO_FILES[k]] = A.missing[k] ? 'MISSING / cannot be played' : 'ok'; }); return o; };   // BULLETRIFT.audio.status() in the console
    // later(fn, ms): delayed effect (shotgun second blast, reload after a shot). Cancelled on pause / leaving the match so nothing plays late.
    A.timers = [];
    A.later = (fn, ms) => { const id = setTimeout(() => { A.timers = A.timers.filter((t) => t !== id); if (!A.paused && on()) fn(); }, ms); A.timers.push(id); };
    A.cancelLater = () => { A.timers.forEach(clearTimeout); A.timers = []; };
    A.busy = {};
    // browsers block sound until the first click / key / touch. On that first gesture: unlock the effect elements and start the wanted music.
    const unlock = () => {
      A.gestured = true;
      try { if (ac && ac.state === 'suspended') ac.resume(); } catch (e) { /* ignore */ }     // a suspended AudioContext (synth effects) wakes on the first valid gesture
      if (!A.unlocked) {
        A.unlocked = true;
        Object.keys(A.pool).forEach((k) => A.pool[k].forEach((a) => { if (!a || A.missing[k] || !a.paused) return; try { a._unl = true; a.muted = true; const p = a.play(); if (p && p.then) p.then(() => { if (!a._unl) return; a._unl = false; a.pause(); a.currentTime = 0; a.muted = false; }).catch(() => { a._unl = false; a.muted = false; }); else { a._unl = false; a.pause(); a.muted = false; } } catch (e) { a._unl = false; a.muted = false; } }));
      }
      startCur();
    };
    ['pointerdown', 'pointerup', 'mouseup', 'keydown', 'touchend', 'click'].forEach((ev) => window.addEventListener(ev, unlock, { capture: true, passive: true }));
    // the lobby file may still be loading when the first gesture arrives: as soon as it can play, start it (only after a real gesture, only if still wanted)
    ['canplay', 'loadeddata'].forEach((ev) => { const m = A.music.lobby; if (m) m.addEventListener(ev, () => { if (A.gestured && A.want === 'lobby' && m.paused) startCur(); }); });
    A.debug = () => { const m = A.music.lobby; return { want: A.want, cur: A.cur, gestured: !!A.gestured, soundOn: on(), volume: mvol(), paused: A.paused, hidden: document.hidden, introActive: !!window.__dlIntroActive, lastPlayError: A.lastErr || null, lobby: m ? { missing: !!A.missing.lobby, src: m.currentSrc || m.src, readyState: m.readyState, networkState: m.networkState, paused: m.paused, loop: m.loop, volume: m.volume, error: m.error && m.error.code, currentTime: +m.currentTime.toFixed(2) } : null }; };   // BULLETRIFT.audio.debug() in the console
    window.addEventListener('dl-intro-end', () => A.refresh());          // intro finished and its music faded out: now the lobby music may start
    document.addEventListener('visibilitychange', () => { if (document.hidden) { stopMusic(); A.flameOff(); A.run(false); } else A.refresh(); });
    document.addEventListener('fullscreenchange', () => A.refresh());
    document.addEventListener('webkitfullscreenchange', () => A.refresh());
    window.addEventListener('pagehide', () => { stopMusic(); A.flameOff(); A.run(false); });
    // menu click sound for every button / card (the three older call sites use AUD.sfx('click', beep) and are swallowed by the repeat guard)
    document.addEventListener('click', (e) => { const t = e.target && e.target.closest ? e.target.closest('button, .btn, .wcard, .mcard') : null; if (t && !t.disabled) A.sfx('click', null, 'ui', undefined, S.uiVol); }, true);   // UI volume slider
    return A;
  })();

  // ---- Touch state (filled by the on-screen buttons) ----
  const T = { left: 0, right: 0, jump: 0, fire: 0, jumpEdge: false, afire: 0, reloadEdge: false, mx: 0 };   // mx = analog run strength 0..1 from the movement stick   // afire = aim-stick auto-fire, reloadEdge = RELOAD button tapped
  const isTouch = window.matchMedia && window.matchMedia('(pointer:coarse)').matches;
  if (isTouch) document.body.classList.add('touch');

  // ---- Mobile dual-joystick controls (touch devices only; PC keyboard/mouse code is not involved) ----
  // LEFT stick: left / right = run, up = jump (the game's existing vertical move). RIGHT stick: 360-degree aim AND fire (held off-centre = shooting). There is no separate fire button.
  // The sticks float: they appear where the thumb lands inside their half of the screen, follow the thumb, and snap back home on release.
  // Every control tracks its own pointer id (setPointerCapture), so move + aim + fire work at the same time.
  T.aimAng = null; T.aimOn = false;       // aim angle in radians (null = never used: the old auto-aim at the opponent), aimOn = thumb currently on the aim stick
  const TC = (() => {
    if (!isTouch) return { reset() {} };
    const st = document.createElement('style');
    st.textContent =
      '.touch.ingame #touch{display:none!important}#tc{display:none;position:absolute;inset:0;pointer-events:none;z-index:3;--S:clamp(78px,23vh,112px);--F:clamp(50px,14vh,66px);' +
      '-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:none}' +
      '.touch.ingame #tc.live{display:block}#tc *{touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}' +
      '#tc .z{position:absolute;bottom:0;height:68%;pointer-events:auto}#tc .zl{left:0;width:40%}#tc .zr{right:0;width:34%}' +
      '#tc .base{position:absolute;width:calc(var(--S) * var(--k,1));height:calc(var(--S) * var(--k,1));margin:0;border-radius:50%;pointer-events:none;opacity:var(--o,.55);' +
      'background:radial-gradient(circle at 50% 40%,rgba(52,56,64,.55),rgba(10,10,14,.65) 72%);border:3px solid rgba(235,238,244,.55);box-shadow:0 4px 10px rgba(0,0,0,.45),inset 0 0 0 2px rgba(0,0,0,.5)}' +
      '#tc .br::after{content:"";position:absolute;left:50%;top:50%;width:calc(var(--th,.7) * 55%);height:calc(var(--th,.7) * 55%);transform:translate(-50%,-50%);border-radius:50%;border:2px dashed rgba(255,138,31,.75);pointer-events:none}' +
      '#tc .base.on{opacity:min(1,calc(var(--o,.55) + .35))}#tc .bl{left:max(3%,env(safe-area-inset-left));bottom:7%}#tc .br{right:max(3%,env(safe-area-inset-right));bottom:7%}' +
      '#tc .knob{position:absolute;left:50%;top:50%;width:44%;height:44%;margin:-22% 0 0 -22%;border-radius:50%;' +
      'background:radial-gradient(circle at 50% 30%,#f4f6fa,#8d939c 60%,#3a3e45);border:2px solid rgba(0,0,0,.6);box-shadow:0 3px 6px rgba(0,0,0,.6)}' +
      '#tc .fb{position:absolute;width:calc(var(--F) * var(--k,1));height:calc(var(--F) * var(--k,1));right:calc(max(3%,env(safe-area-inset-right)) + var(--S) + 14px);bottom:12%;pointer-events:auto;border-radius:50%;' +
      'font-weight:900;font-family:Arial,sans-serif;font-size:calc(var(--F) * var(--k,1) * .22);letter-spacing:.5px;color:#fff;text-shadow:0 2px 3px #000;display:flex;align-items:center;justify-content:center;padding:0;' +
      'border:3px solid rgba(235,238,244,.75);background:radial-gradient(circle at 50% 35%,rgba(150,40,40,.95),rgba(70,12,12,.95) 75%);box-shadow:0 5px 10px rgba(0,0,0,.55),inset 0 0 0 2px rgba(0,0,0,.6);opacity:var(--o,.9)}' +
      '#tc .rb{bottom:12%;background:radial-gradient(circle at 50% 35%,rgba(40,100,170,.95),rgba(10,28,62,.95) 75%);font-size:calc(var(--F) * var(--k,1) * .16)}' +
      '#tc .fb.on{transform:scale(.92);filter:brightness(.8)}';
    document.head.appendChild(st);
    const root = document.createElement('div'); root.id = 'tc';
    const offCss = '#tc .off{display:none!important}';
    root.innerHTML = '<div class="z zl"></div><div class="z zr"></div><div class="base bl"><div class="knob"></div></div><div class="base br"><div class="knob"></div></div><button class="fb rb" type="button" aria-label="Reload">RELOAD</button>';
    document.getElementById('ui').appendChild(root);
    ['contextmenu', 'selectstart', 'dragstart', 'gesturestart'].forEach((ev) => root.addEventListener(ev, (e) => e.preventDefault()));
    root.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    root.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    const zl = root.querySelector('.zl'), zr = root.querySelector('.zr'), bl = root.querySelector('.bl'), br = root.querySelector('.br'), rb = root.querySelector('.rb');
    // touch options (not part of the layout): whether the optional RELOAD button is shown
    const OKEY = 'bulletrift.touchopt.v1', PREF = { reload: 1, fz: 1 }, FZ = [0.55, 0.7, 0.85], FZN = ['NEAR', 'MEDIUM', 'FAR'];   // fz = firing threshold (how far out the aim stick must be pushed to shoot)
    try { const o = JSON.parse(localStorage.getItem(OKEY) || 'null'); if (o && typeof o === 'object') { PREF.reload = o.reload === 0 ? 0 : 1; PREF.fz = (o.fz === 0 || o.fz === 2) ? o.fz : 1; } } catch (x) { /* storage blocked */ }
    let refreshOpts = () => {};   // set once the Settings buttons exist
    const savePref = () => { try { localStorage.setItem(OKEY, JSON.stringify(PREF)); } catch (x) { /* ignore */ } };
    let raf = 0;
    // one floating stick: zone = where a touch may start, base/knob = its look, cb(nx, ny, active) gets the stick vector (each -1..1, y down)
    let homeOf = () => {};                                    // set by the HUD layout code below: puts a control back at its saved/original place
    const stick = (zone, base, cb, key) => {
      const knob = base.firstElementChild; let pid = null, cx = 0, cy = 0, R = 40;
      const place = () => { homeOf(key); };
      const end = () => { pid = null; place(); base.classList.remove('on'); knob.style.transform = ''; cb(0, 0, false); };
      const vec = (e) => {
        let dx = e.clientX - cx, dy = e.clientY - cy; const d = Math.hypot(dx, dy);
        if (d > R) {                                           // dragged past the rim: the base follows the thumb
          const k = (d - R) / d; const r = root.getBoundingClientRect(), z = zone.getBoundingClientRect();
          cx = Math.min(Math.max(cx + dx * k, Math.max(r.left, z.left) + R), Math.min(r.right, z.right) - R); cy = Math.min(Math.max(cy + dy * k, r.top + R), r.bottom - R);
          base.style.left = (cx - R - r.left) + 'px'; base.style.top = (cy - R - r.top) + 'px';
          dx = e.clientX - cx; dy = e.clientY - cy;
        }
        const m = Math.hypot(dx, dy) || 1, c = Math.min(1, m / R);
        const nx = (dx / m) * c, ny = (dy / m) * c;
        knob.style.transform = 'translate(' + (nx * R * 0.55) + 'px,' + (ny * R * 0.55) + 'px)';
        cb(nx, ny, true);
      };
      zone.addEventListener('pointerdown', (e) => {
        if (pid !== null) return; e.preventDefault(); pid = e.pointerId; try { zone.setPointerCapture(pid); } catch (x) { /* ignore */ }
        const r = root.getBoundingClientRect(), z = zone.getBoundingClientRect(); R = base.offsetWidth / 2 || 40;
        cx = Math.min(Math.max(e.clientX, Math.max(r.left, z.left) + R), Math.min(r.right, z.right) - R); cy = Math.min(Math.max(e.clientY, r.top + R), r.bottom - R);
        base.style.right = base.style.bottom = 'auto'; base.style.left = (cx - R - r.left) + 'px'; base.style.top = (cy - R - r.top) + 'px'; base.classList.add('on');
        vec(e);
      });
      zone.addEventListener('pointermove', (e) => { if (e.pointerId === pid) { e.preventDefault(); vec(e); } });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => zone.addEventListener(ev, (e) => { if (e.pointerId === pid) end(); }));
      return { end };
    };
    // LEFT: run / jump. Up is held -> the game's jump is requested every frame (it only fires on the ground, exactly like pressing W).
    let up = false;
    const loop = () => { raf = 0; if (up) { T.jumpEdge = true; raf = requestAnimationFrame(loop); } };
    const left = stick(zl, bl, (nx, ny, on) => {
      T.left = on && nx < -0.15 ? 1 : 0; T.right = on && nx > 0.15 ? 1 : 0;      // small dead zone; how far you push sets the speed (T.mx)
      T.mx = on ? Math.min(1, Math.max(0, (Math.abs(nx) - 0.15) / 0.75)) : 0;
      const u = on && ny < -0.5 && Math.abs(nx) < 1.01;
      if (u && !up) T.jumpEdge = true;
      up = u; T.jump = u ? 1 : 0; if (up && !raf) raf = requestAnimationFrame(loop);
    }, 'move');
    // RIGHT: 360-degree aim. Letting go keeps the last direction (no movement, no firing).
    const aim = stick(zr, br, (nx, ny, on) => {
      const mg = Math.hypot(nx, ny);
      if (on && mg > 0.18) { T.aimAng = Math.atan2(ny, nx); T.aimOn = true; } else T.aimOn = false;      // inner zone (past the small dead zone): aim only, no shots
      const th = FZ[PREF.fz] || FZ[1];                                                                  // outer zone: past the firing threshold the stick also shoots; a small gap stops flicker at the edge
      T.afire = (on && mg > (T.afire ? th - 0.06 : th)) ? 1 : 0;
    }, 'aim');
    // RELOAD: one tap = the game's own reload (same as pressing R); its own pointer, independent of both sticks
    let rp = null;
    const rOff = () => { rp = null; rb.classList.remove('on'); };
    rb.addEventListener('pointerdown', (e) => { if (rp !== null) return; e.preventDefault(); rp = e.pointerId; try { rb.setPointerCapture(rp); } catch (x) { /* ignore */ } T.reloadEdge = true; rb.classList.add('on'); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => rb.addEventListener(ev, (e) => { if (e.pointerId === rp) rOff(); }));
    // ---- CUSTOMIZE HUD (Settings -> CUSTOMIZE HUD): move + resize each control, saved per device in localStorage ----
    // Layout format: { move:{x,y,s}, aim:{x,y,s}, fire:{x,y,s} }  x,y = centre as a fraction of the screen (so it scales with any resolution), s = size multiplier.
    // Only controls the player changed are stored; the others keep the original layout. The editor shows copies of the controls, the real ones stay off (no accidental play).
    const HKEY = 'bulletrift.hud.v1', HNAME = { move: 'MOVEMENT STICK', aim: 'AIM + FIRE STICK', reload: 'RELOAD BUTTON' }, KEYS = ['move', 'aim', 'reload'], DO = { move: 0.55, aim: 0.55, reload: 0.9 };
    const cl = (v, a, b) => Math.min(b, Math.max(a, v));
    const loadLay = () => { const out = {}; try { const o = JSON.parse(localStorage.getItem(HKEY) || 'null'); if (o && typeof o === 'object') KEYS.forEach((k) => { const e = o[k]; if (e && isFinite(e.x) && isFinite(e.y) && isFinite(e.s)) out[k] = { x: cl(+e.x, 0, 1), y: cl(+e.y, 0, 1), s: cl(+e.s, 0.6, 1.8), o: isFinite(e.o) ? cl(+e.o, 0.2, 1) : DO[k] }; }); } catch (x) { /* storage blocked */ } return out; };
    let LAY = loadLay();
    const uiEl = document.getElementById('ui');
    const dims = () => { const r = uiEl.getBoundingClientRect(), vh = window.innerHeight; return { W: r.width || window.innerWidth, H: r.height || window.innerHeight, S: Math.min(112, Math.max(78, vh * 0.23)), F: Math.min(66, Math.max(50, vh * 0.14)) }; };
    const TOP = 0.3;                                                       // controls stay below the top 30% (score bars / pause buttons)
    const geo = (k, e, d) => {                                              // centre + size in px, always fully inside the allowed area
      const sz = (k === 'reload' ? d.F : d.S) * e.s, top = Math.min(d.H * TOP + sz / 2, d.H - sz / 2);
      const cx = cl(e.x * d.W, sz / 2, d.W - sz / 2), cy = cl(e.y * d.H, top, d.H - sz / 2); return { sz, cx, cy };
    };
    const dflt = (k, d) => Object.assign(k === 'move' ? { x: (0.03 * d.W + d.S / 2) / d.W, y: (d.H * 0.93 - d.S / 2) / d.H, s: 1 } : k === 'aim' ? { x: (d.W * 0.97 - d.S / 2) / d.W, y: (d.H * 0.93 - d.S / 2) / d.H, s: 1 }
      : { x: (d.W * 0.97 - d.S - 14 - d.F / 2) / d.W, y: (d.H * 0.88 - d.F / 2) / d.H, s: 1 }, { o: DO[k] });
    const els = { move: bl, aim: br, reload: rb }, zones = { move: zl, aim: zr };
    const setBox = (el, left, top, w, h) => { el.style.right = el.style.bottom = 'auto'; el.style.left = left + 'px'; el.style.top = top + 'px'; if (w) { el.style.width = w + 'px'; el.style.height = h + 'px'; } };
    const clearBox = (el) => { el.style.left = el.style.top = el.style.right = el.style.bottom = el.style.width = el.style.height = ''; el.style.removeProperty('--k'); el.style.removeProperty('--o'); };
    homeOf = (k) => {                                                        // put one real control (and its touch zone) at its saved or original place
      const el = els[k], e = LAY[k], z = zones[k];
      if (!e) { clearBox(el); if (z) clearBox(z); return; }
      const d = dims(), g = geo(k, e, d); el.style.setProperty('--k', e.s); el.style.setProperty('--o', e.o); setBox(el, g.cx - g.sz / 2, g.cy - g.sz / 2);
      if (z) { const p = g.sz * 0.6, l = Math.max(0, g.cx - g.sz / 2 - p), t = Math.max(0, g.cy - g.sz / 2 - p), r2 = Math.min(d.W, g.cx + g.sz / 2 + p), b2 = Math.min(d.H, g.cy + g.sz / 2 + p); setBox(z, l, t, r2 - l, b2 - t); }
    };
    const applyVis = () => { rb.classList.toggle('off', !PREF.reload); if (!PREF.reload) rOff(); };
    const applyAll = () => { KEYS.forEach((k) => { if (!els[k].classList.contains('on')) homeOf(k); }); applyVis(); };
    applyAll(); window.addEventListener('resize', () => { applyAll(); if (!ed.hidden) drawEd(); });
    window.addEventListener('orientationchange', () => setTimeout(() => { applyAll(); if (!ed.hidden) drawEd(); }, 250));
    // ----- the editor screen
    const es = document.createElement('style');
    es.textContent = st.textContent.split('#tc ').join('#hudEd ').replace(/\.touch\.ingame #hudEd[^}]*}/g, '') +
      '#hudEd{position:absolute;inset:0;z-index:30;background:rgba(5,5,24,.82);pointer-events:auto;--S:clamp(78px,23vh,112px);--F:clamp(50px,14vh,66px);touch-action:none;-webkit-user-select:none;user-select:none}' +
      '#hudEd[hidden]{display:none}#hudEd .base,#hudEd .fb{pointer-events:auto;opacity:max(.6,var(--o,.95));cursor:grab;touch-action:none}#hudEd .dim{opacity:.3!important;border-style:dashed!important}#hudEd .base.sel,#hudEd .fb.sel{outline:3px dashed #ff8a1f;outline-offset:6px;box-shadow:0 0 20px rgba(255,138,31,.85)}' +
      '#hudEd .eb{position:absolute;top:6px;left:50%;transform:translateX(-50%);display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:center;width:max-content;max-width:96%;box-sizing:border-box;z-index:2;' +
      'background:rgba(10,12,40,.94);border:3px solid #27e8ff;border-radius:12px;padding:6px 8px;color:#fff;font:bold 12px Arial,sans-serif}' +
      '#hudEd .eb .btn{min-height:34px;padding:4px 12px;font-size:12px}#hudEd .eb b{color:#ff8a1f;min-width:104px;text-align:center}#hudEd .eb input[type=range]{width:110px;height:24px;accent-color:#ff8a1f}#hudEd .eb .lb{color:#bcd7ff;font-size:11px}' +
      '#hudEd .eb .pm{min-width:34px;padding:4px 0}#hudEd .tag{position:absolute;z-index:3;pointer-events:none;background:#ff8a1f;color:#1a0d00;font:900 11px Arial,sans-serif;padding:2px 8px;border-radius:9px;white-space:nowrap;transform:translateX(-50%)}' +
      '#hudEd .hint{position:absolute;left:0;right:0;top:42%;text-align:center;color:#bcd7ff;font:12px Arial,sans-serif;pointer-events:none}';
    document.head.appendChild(es); st.textContent += offCss;
    const ed = document.createElement('div'); ed.id = 'hudEd'; ed.hidden = true;
    ed.innerHTML = '<div class="eb"><button class="btn sm" id="hBack" type="button">BACK</button><button class="btn sm" id="hReset" type="button">RESET TO DEFAULT</button>' +
      '<b id="hName">MOVEMENT STICK</b><button class="btn sm pm" id="hMin" type="button">&minus;</button><input id="hSize" type="range" min="60" max="180" step="5" value="100" aria-label="Size"><button class="btn sm pm" id="hPlus" type="button">+</button><span id="hPct" style="min-width:38px;text-align:center">100%</span>' +
      '<span style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap"><span class="lb">OPACITY</span><input id="hOp" type="range" min="20" max="100" step="5" value="90" aria-label="Opacity"><span id="hOpv" style="min-width:34px;text-align:center">90%</span></span><button class="btn sm" id="hVis" type="button">SHOWN: ON</button>' +
      '<button class="btn sm alt" id="hSave" type="button">SAVE</button></div>' +
      '<div class="hint">Drag a control to move it. Tap a control to select it, then change its size.</div>' +
      '<div class="base" data-k="move"><div class="knob"></div></div><div class="base" data-k="aim"><div class="knob"></div></div><button class="fb rb" data-k="reload" type="button">RELOAD</button><div class="tag" id="hTag"></div>';
    uiEl.appendChild(ed);
    ['contextmenu', 'selectstart', 'dragstart'].forEach((ev) => ed.addEventListener(ev, (e) => e.preventDefault()));
    ed.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    const gh = {}; KEYS.forEach((k) => { gh[k] = ed.querySelector('[data-k="' + k + '"]'); });
    let draft = {}, dirty = {}, selK = 'move', draftV = { reload: 1 }, retTo = 'settings';
    const drawEd = () => {
      const d = dims();
      KEYS.forEach((k) => {
        const e = draft[k], g = geo(k, e, d); e.x = g.cx / d.W; e.y = g.cy / d.H;     // keep the stored value inside the screen
        gh[k].style.setProperty('--k', e.s); gh[k].style.setProperty('--o', e.o); setBox(gh[k], g.cx - g.sz / 2, g.cy - g.sz / 2); gh[k].classList.toggle('sel', k === selK); gh[k].classList.toggle('dim', k === 'reload' && !draftV[k]);
      });
      const g = geo(selK, draft[selK], d), tag = ed.querySelector('#hTag'); tag.textContent = 'SELECTED: ' + HNAME[selK]; tag.style.left = g.cx + 'px'; tag.style.top = Math.max(2, g.cy - g.sz / 2 - 26) + 'px';
      ed.querySelector('#hName').textContent = HNAME[selK]; const pct = Math.round(draft[selK].s * 100); ed.querySelector('#hSize').value = pct; ed.querySelector('#hPct').textContent = pct + '%';
      const op = Math.round(draft[selK].o * 100); ed.querySelector('#hOp').value = op; ed.querySelector('#hOpv').textContent = op + '%';
      const hv = ed.querySelector('#hVis'), opt = selK === 'reload'; hv.disabled = !opt; hv.textContent = opt ? 'SHOWN: ' + (draftV[selK] ? 'ON' : 'OFF') : 'ALWAYS ON';
    };
    const openEd = (from) => {
      TC.reset(); const d = dims(); draft = {}; dirty = {}; selK = 'move'; draftV = { reload: PREF.reload }; retTo = from || 'settings';
      KEYS.forEach((k) => { draft[k] = LAY[k] ? Object.assign({}, LAY[k]) : dflt(k, d); });
      document.getElementById(retTo).hidden = true; ed.hidden = false; drawEd();
    };
    const closeEd = () => { ed.hidden = true; document.getElementById(retTo).hidden = false; };
    KEYS.forEach((k) => {
      let pid = null, ox = 0, oy = 0; const el = gh[k];
      el.addEventListener('pointerdown', (e) => {
        if (pid !== null) return; e.preventDefault(); pid = e.pointerId; try { el.setPointerCapture(pid); } catch (x) { /* ignore */ }
        selK = k; const d = dims(), r = uiEl.getBoundingClientRect(), g = geo(k, draft[k], d); ox = e.clientX - r.left - g.cx; oy = e.clientY - r.top - g.cy; drawEd();
      });
      el.addEventListener('pointermove', (e) => {
        if (e.pointerId !== pid) return; e.preventDefault(); const d = dims(), r = uiEl.getBoundingClientRect();
        draft[k].x = (e.clientX - r.left - ox) / d.W; draft[k].y = (e.clientY - r.top - oy) / d.H; dirty[k] = true; drawEd();
      });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => el.addEventListener(ev, (e) => { if (e.pointerId === pid) pid = null; }));
    });
    ed.querySelector('#hOp').addEventListener('input', (e) => { draft[selK].o = cl(+e.target.value, 20, 100) / 100; dirty[selK] = true; drawEd(); });
    ed.querySelector('#hVis').addEventListener('click', () => { if (selK === 'reload') { draftV[selK] = draftV[selK] ? 0 : 1; drawEd(); } });
    const setSize = (pct) => { draft[selK].s = cl(pct, 60, 180) / 100; dirty[selK] = true; drawEd(); };
    ed.querySelector('#hSize').addEventListener('input', (e) => setSize(+e.target.value));
    ed.querySelector('#hMin').addEventListener('click', () => setSize(Math.round(draft[selK].s * 100) - 10));
    ed.querySelector('#hPlus').addEventListener('click', () => setSize(Math.round(draft[selK].s * 100) + 10));
    ed.querySelector('#hBack').addEventListener('click', closeEd);                                   // leaves without saving
    ed.querySelector('#hReset').addEventListener('click', () => {                                    // back to the original layout (also removes the saved one)
      LAY = {}; try { localStorage.removeItem(HKEY); } catch (x) { /* ignore */ }
      PREF.reload = 1; draftV = { reload: 1 }; savePref(); refreshOpts();
      const d = dims(); KEYS.forEach((k) => { draft[k] = dflt(k, d); }); dirty = {}; applyAll(); drawEd(); toast('HUD reset to default.');
    });
    ed.querySelector('#hSave').addEventListener('click', () => {
      KEYS.forEach((k) => { if (dirty[k]) LAY[k] = { x: +draft[k].x.toFixed(4), y: +draft[k].y.toFixed(4), s: +draft[k].s.toFixed(2), o: +draft[k].o.toFixed(2) }; });
      PREF.reload = draftV.reload; savePref();
      try { localStorage.setItem(HKEY, JSON.stringify(LAY)); } catch (x) { /* ignore */ }
      applyAll(); closeEd(); toast('HUD layout saved.');
    });
    const sc = document.getElementById('sControls');
    if (sc && sc.parentNode) { const row = document.createElement('div'); row.className = 'row'; row.innerHTML = '<button id="sHud" class="btn sm" type="button">CUSTOMIZE HUD</button>'; sc.parentNode.insertAdjacentElement('afterend', row); row.firstChild.addEventListener('click', () => openEd('settings'));
      const r3 = document.createElement('div'); r3.className = 'row'; r3.innerHTML = '<button id="sRelB" class="btn sm" type="button"></button><button id="sFz" class="btn sm" type="button"></button>';
      row.insertAdjacentElement('afterend', r3);
      const lab = () => { $('sRelB').textContent = 'RELOAD BUTTON: ' + (PREF.reload ? 'ON' : 'OFF'); $('sFz').textContent = 'FIRE ZONE: ' + FZN[PREF.fz]; root.style.setProperty('--th', FZ[PREF.fz]); };
      $('sFz').addEventListener('click', () => { PREF.fz = (PREF.fz + 1) % 3; savePref(); lab(); });
      $('sRelB').addEventListener('click', () => { PREF.reload = PREF.reload ? 0 : 1; savePref(); applyVis(); lab(); });
      lab(); refreshOpts = lab;
      const cb = document.getElementById('cBack');   // Settings > CONTROLS > EDIT HUD
      if (cb && cb.parentNode) { const eb = document.createElement('button'); eb.className = 'btn sm'; eb.type = 'button'; eb.id = 'cEditHud'; eb.textContent = 'EDIT HUD'; cb.insertAdjacentElement('beforebegin', eb); eb.addEventListener('click', () => openEd('controls')); }
    }
    // the controls exist only while a fight is live: on the weapon screen, pause, and result screens they vanish and cannot block the menu buttons
    const sync = () => { const on = document.body.classList.contains('ingame') && !BR.over && !BR.selecting && !paused; if (on !== root.classList.contains('live')) { root.classList.toggle('live', on); if (!on) api.reset(); } };
    const api = { reset() { left.end(); aim.end(); rOff(); up = false; T.aimOn = false; T.afire = 0; T.mx = 0; T.reloadEdge = false; } };
    setInterval(sync, 80);
    return api;
  })();


  // =====================  DOM UI  =====================
  // ---- Best-of-3 series for Play vs Robot: first to 2 match wins. Lives outside the scene so the score survives scene restarts. ----
  const SER = { active: false, p: 0, b: 0, match: 1, counted: {} };
  const oppName = () => (BR.mpLive && BR.mpOpponent ? BR.mpOpponent.name.toUpperCase() : 'ROBOT');
  const serReset = () => { SER.active = true; SER.p = 0; SER.b = 0; SER.match = 1; SER.counted = {}; SER.sid = Date.now().toString(36) + Math.random().toString(36).slice(2, 7); };

  const BR = { series: SER, selecting: false, refresh() {}, go() { toast('The game engine did not load. Check your internet connection and refresh the page.'); }, over: false };
  let gender = S.gender;

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 3200);
  }
  function refreshUI() {
    $('uname').textContent = S.name || 'Set username';
    $('info').textContent = (S.name || 'PLAYER') + '\n' + (S.gender === 'female' ? 'Female' : 'Male') + ' soldier\nWeapon: ' + WEAPONS[S.weapon].name;
    $('btnSound').innerHTML = S.sound ? '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" ><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.2 9a4.2 4.2 0 0 1 0 6M17.6 6.6a7.6 7.6 0 0 1 0 10.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" ><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    $('sToggle').textContent = 'SOUND: ' + (S.sound ? 'ON' : 'OFF'); $('sIntro').textContent = 'SHOW INTRO: ' + (S.showIntro ? 'ON' : 'OFF');
    document.querySelectorAll('#wgrid .wcard').forEach((c) => {
      const on = c.dataset.w === S.weapon, lk = isLocked(c.dataset.w);
      c.classList.toggle('sel', on && !lk); c.classList.toggle('locked', lk); c.querySelector('i').textContent = lk ? lockText() : on ? 'SELECTED' : '';
    });
  }
  function setGender(g) { gender = g; $('gMale').classList.toggle('sel', g === 'male'); $('gFemale').classList.toggle('sel', g === 'female'); }
  function openProfile(first) {
    $('pname').value = S.name; setGender(S.gender); $('perr').textContent = '';
    $('ptitle').textContent = first ? 'WELCOME! CHOOSE YOUR NAME' : 'PROFILE';
    $('pback').hidden = first; $('profile').hidden = false;
  }
  function saveProfile() {
    const v = $('pname').value.trim();
    if (v.length < 3 || v.length > 12) { $('perr').textContent = 'Username must be 3 to 12 characters.'; return; }
    if (!/^[A-Za-z0-9 _-]+$/.test(v)) { $('perr').textContent = 'Use only letters, numbers, spaces, _ or -.'; return; }
    S.name = v; S.gender = gender; save(); refreshUI(); BR.refresh(); $('profile').hidden = true;
  }
  const needName = () => { if (S.name) return false; openProfile(true); return true; };

  UKEYS.forEach((k) => {
    const c = document.createElement('button');
    c.className = 'wcard'; c.dataset.w = k;
    c.innerHTML = '<img alt=""><b></b><span></span><i></i>';
    c.querySelector('b').textContent = WEAPONS[k].name; c.querySelector('span').textContent = WEAPONS[k].desc;
    c.onclick = () => { if (isLocked(k)) { toast(lockText()); return; } S.weapon = k; save(); refreshUI(); BR.refresh(); };
    $('wgrid').appendChild(c);
  });

  $('btnProfile').onclick = () => openProfile(false);
  $('pback').onclick = () => { $('profile').hidden = true; };
  $('psave').onclick = saveProfile;
  $('pname').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveProfile(); e.stopPropagation(); });
  $('gMale').onclick = () => setGender('male');
  $('gFemale').onclick = () => setGender('female');
  $('btnArmory').onclick = () => { $('armory').hidden = false; };
  $('aback').onclick = () => { $('armory').hidden = true; };
  $('btnRobot').onclick = () => {   // always a fresh series; the map is chosen first, then the arena opens and the weapon screen follows as before
    if (needName()) return;
    AUD.sfx('click', () => beep(700, 0.05, 'square'), 'ui');
    BR.mpMap = null; MapSelect.open({ subtitle: 'PLAY VS ROBOT', difficulty: true, onDone: () => { BR.series.active = false; BR.go('Arena'); } });
  };
  $('btnMulti').onclick = () => { BR.mpMap = null; BR.mpOpponent = null; $('mp').hidden = false; };   // choose: quick (public) match, create a private room, or join one
  $('mpQuick').onclick = () => { $('mp').hidden = true; $('mm').hidden = false; Matchmaking.start(); };   // public matchmaking, unchanged: no map screen, the service picks ONE random map
  $('mpCreate').onclick = () => Private.open('create');
  $('mpJoin').onclick = () => Private.open('join');
  $('mpBack').onclick = () => { $('mp').hidden = true; };
  $('sControls').onclick = () => { $('settings').hidden = true; $('controls').hidden = false; };   // Settings > CONTROLS; BACK returns to Settings
  $('cBack').onclick = () => { $('controls').hidden = true; $('settings').hidden = false; };
  $('btnExit').onclick = () => { if (BR.over) BR.go('Lobby'); else setPause(true); };
  $('btnSound').onclick = () => { S.sound = !S.sound; save(); refreshUI(); AUD.refresh(); };
  $('btnFs').onclick = () => {
    const el = document.documentElement, req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) { toast('Fullscreen is not supported on this browser.'); return; }
    if (document.fullscreenElement || document.webkitFullscreenElement) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    const p = req.call(el);
    if (p && p.then) p.then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* ignore */ } }).catch(() => toast('Fullscreen was blocked.'));
  };
  const tpid = new Map();
  document.querySelectorAll('#touch [data-k]').forEach((b) => {
    const k = b.dataset.k;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } tpid.set(e.pointerId, b); T[k] = 1; if (k === 'jump') T.jumpEdge = true; b.classList.add('on'); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => b.addEventListener(ev, (e) => { tpid.delete(e.pointerId); T[k] = 0; b.classList.remove('on'); }));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  });
  document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => { b.closest('.panel').hidden = true; }; });
  $('btnSettings').onclick = () => { $('settings').hidden = false; };
  $('sIntro').onclick = () => { S.showIntro = !S.showIntro; save(); refreshUI(); };
  $('sToggle').onclick = () => { S.sound = !S.sound; save(); refreshUI(); AUD.refresh(); };
  // Separate volume sliders (saved): enemy/robot firing, and the damage voice you hear when YOUR character is hit. Your own firing stays at 100%.
  [['sMyVol', 'myVol', 'sMyVal'], ['sEnemyVol', 'enemyVol', 'sEnemyVal'], ['sDamageVol', 'damageVol', 'sDamageVal'], ['sMusicVol', 'musicVol', 'sMusicVal'], ['sUiVol', 'uiVol', 'sUiVal']].forEach(([id, key, lab]) => {
    const el = $(id), paint = () => { el.value = Math.round(S[key] * 100); $(lab).textContent = Math.round(S[key] * 100) + '%'; };
    paint();
    el.oninput = () => { S[key] = Math.min(1, Math.max(0, Number(el.value) / 100)); $(lab).textContent = Math.round(S[key] * 100) + '%'; if (key === 'musicVol') AUD.setVolume('music', S[key]); };
    el.onchange = () => { save(); if (S.sound && key !== 'musicVol') AUD.sfx(key === 'damageVol' ? (gl() === 'F' ? 'damageF' : 'damageM') : key === 'uiVol' ? 'click' : 'pistol', null, 'prev', undefined, S[key]); };   // short preview when you let go
    BR.paintVols = (BR.paintVols || []).concat(paint);
  });

  // ---- CUSTOMIZE: pick items in any category (or a whole bundle), preview them, then EQUIP. Skins keep their original level unlocks. ----
  const cu = { tab: 'bundles', pend: null, prevId: null };
  const cuTabs = () => [['bundles', 'BUNDLES']].concat(OUTFIT_CATS).concat([['skins', 'SKINS']]);   // (a function: OUTFIT_CATS is defined further down)
  function cuPaintPreview() {
    const cv = $('cuCanvas'); if (!cv || !cv.getContext || !game) return;
    const id = ensureLook(lookIdFor(gl(), skinIdx(), cu.pend)), old = cu.prevId; cu.prevId = id;
    if (old && old !== id && old !== lookId()) dropLook(old);   // keep the texture cache small while browsing
    paintLook(cv, id, S.weapon);
  }
  // Draws the character from the same textures the game uses. pose (optional, for the exported frames):
  //   { th: [frontThigh, frontShin, backThigh, backShin] (radians, + = foot forward), tilt, head: 'n'|'b'|'h'|'w', ga: gun angle, flash: bool, lie: bool, shadow: bool, bg: bool }
  function paintLook(cv, id, wk, pose) {
    pose = pose || {};
    const T = game.textures, x = cv.getContext('2d'), u = pose.u || 3.1, cx = pose.cx || 96, fy = cv.height - 8, W_ = WA[wk], th = pose.th || [0, 0, 0, 0], tilt = pose.tilt || 0, ga = pose.ga || 0;
    x.clearRect(0, 0, cv.width, cv.height);
    if (pose.shadow !== false) { x.fillStyle = 'rgba(0,0,0,.28)'; x.beginPath(); x.ellipse(cx, fy + 2, 40, 6, 0, 0, 7); x.fill(); }
    x.save(); if (pose.lie) { x.translate(cx, fy - 4); x.rotate(-Math.PI / 2 * 0.97); x.translate(-cx, -(fy - 4)); }
    const img = (key, ox, oy, X, Y, sc, rot, dim) => {
      const src = T.get(key).getSourceImage(), w = src.width / 4 * u * sc, h = src.height / 4 * u * sc;
      x.save(); x.translate(cx + X * u, fy + (Y - 25) * u); x.rotate(rot || 0); if (dim) x.filter = 'brightness(.72)'; x.drawImage(src, -ox * w, -oy * h, w, h); x.restore();
    };
    const hip = 6.5, leg = (hx, a, b, dim) => { img('k' + id, 6.5 / 14, 2 / 15, hx + 8 * Math.sin(a), hip + 8 * Math.cos(a), 1, -b, dim); img('u' + id, 0.5, 2 / 13, hx, hip, 1, -a, dim); };
    leg(-2.5, th[2], th[3], 1); leg(2.5, th[0], th[1], 0);
    const R = (px, py, ang) => [px * Math.cos(ang) - py * Math.sin(ang), px * Math.sin(ang) + py * Math.cos(ang)];   // rotate about the hips by tilt
    const at = (px, py) => { const r = R(px, py - hip, tilt); return [r[0], r[1] + hip]; };
    const tp = at(0, -1), hp = at(1.5, -17.5), sp = at(2, -3);
    img('t' + id, 0.5, 0.5, tp[0], tp[1], 1, tilt); img('h' + id + (pose.head || 'n'), 0.5, 0.5, hp[0], hp[1], 0.82, tilt);
    const shx = sp[0], shy = sp[1], gx = shx + 10 * Math.cos(ga), gy = shy + 10 * Math.sin(ga);
    const arm = (tx, ty, dim, mx, ex, part) => { const dx = tx - shx, dy = ty - shy, d = Math.hypot(dx, dy), sc = ex ? Math.min(mx, Math.max(0.6, (d - ARM_HAND) / ARM_SLV)) : Math.min(mx || 1.5, Math.max(0.6, d / ARM_L)); const src = T.get('a' + id).getSourceImage(), w = src.width / 4 * u * sc, h = src.height / 4 * u;
      x.save(); x.translate(cx + shx * u, fy + (shy - 25) * u); x.rotate(Math.atan2(dy, dx)); if (dim) x.filter = 'brightness(.8)';
      const pw = u / 4, sw = src.width, sh = src.height;   // stretched sleeve + unstretched hand (same split as the in-game rig)
      if (part !== 'hand') x.drawImage(src, 0, 0, sw * 0.55, sh, -sw * 0.25 * pw * sc, -0.5 * h, sw * 0.55 * pw * sc, h); if (part !== 'sleeve') x.drawImage(src, sw * 0.5, 0, sw * 0.5, sh, sw * (ex ? 0.3 : 0.25) * pw * sc, -0.5 * h, sw * 0.5 * pw, h); x.restore(); };
    const L = (pt) => { const r = R((pt[0] - W_.o[0]) * W_.gs, (pt[1] - W_.o[1]) * W_.gs, ga); return [gx + r[0], gy + r[1]]; };
    const Hh = L(W_.h), Ss = L(wk === 'pistol' ? W_.s : [W_.h[0] + 2, W_.h[1]]); const two = false;   // every weapon is held like the pistol: both arms meet at the grip, so one hand shows and the shoulders stay natural
    if (two) arm(Ss[0], Ss[1], true, 3.2, true, 'sleeve');                       // support arm behind the gun
    img('w_' + wk, W_.o[0] / 64, W_.o[1] / 20, gx, gy, W_.gs, ga);
    arm(Ss[0], Ss[1], true, two ? 3.2 : 2.2, two, two ? 'hand' : undefined); arm(Hh[0], Hh[1], false);
    if (pose.flash) { const m = L([W_.m ? W_.m[0] : 62, W_.m ? W_.m[1] : 8]); x.fillStyle = '#ffd24a'; x.beginPath(); const X0 = cx + m[0] * u, Y0 = fy + (m[1] - 25) * u; x.moveTo(X0, Y0 - 9); x.lineTo(X0 + 22, Y0); x.lineTo(X0, Y0 + 9); x.lineTo(X0 + 5, Y0); x.fill(); x.fillStyle = '#fff6c8'; x.beginPath(); x.arc(X0 + 3, Y0, 4, 0, 7); x.fill(); }
    x.restore();
  }
  BR.paintLook = (cv, G, skinI, look, wk, pose) => paintLook(cv, ensureLook(lookIdFor(G, skinI, look)), wk, pose);   // used to export the character frames
  const cuEq = (a, b) => lookKey(a) === lookKey(b);
  function buildCustomize() {
    if (!cu.pend) cu.pend = Object.assign({}, S.look);
    $('cMale').classList.toggle('sel', S.gender === 'male'); $('cFemale').classList.toggle('sel', S.gender === 'female');
    const tabs = $('cuTabs'); tabs.innerHTML = '';
    cuTabs().forEach(([k, label]) => { const t = document.createElement('button'); t.className = 'ctab' + (cu.tab === k ? ' sel' : ''); t.textContent = label; t.onclick = () => { cu.tab = k; buildCustomize(); }; tabs.appendChild(t); });
    const grid = $('sgrid'); grid.innerHTML = '';
    const card = (name, sw, status, sel, equipped, onclick, disabled) => {
      const b = document.createElement('button'); b.className = 'wcard' + (sel ? ' sel' : '') + (equipped ? ' eq' : ''); b.disabled = !!disabled;
      const n = document.createElement('b'); n.textContent = name;
      const w = document.createElement('span'); w.style.cssText = 'height:10px;min-height:10px;border-radius:5px;margin:5px 0;background:' + sw;
      const st = document.createElement('i'); st.textContent = status; b.append(n, w, st); b.onclick = onclick; grid.appendChild(b);
    };
    const hx = (v) => '#' + v.toString(16).padStart(6, '0');
    if (cu.tab === 'skins') {
      $('cuHint').textContent = 'Skins are the colour theme of the default pieces (cosmetic only, unlocked by player level).';
      SKINS.forEach((sk, i) => {
        const ok = level() >= sk.lvl, on = skinIdx() === i;
        card(sk.name, 'linear-gradient(90deg,' + hx(sk[S.gender === 'female' ? 'F' : 'M'][0]) + ',' + hx(sk[S.gender === 'female' ? 'F' : 'M'][1]) + ')', !ok ? 'LOCKED - reach level ' + sk.lvl : (on ? 'EQUIPPED' : 'UNLOCKED'), on, on,
          () => { S.skin = sk.id; save(); BR.refresh(); buildCustomize(); }, !ok);
      });
    } else if (cu.tab === 'bundles') {
      $('cuHint').textContent = 'A bundle is a ready-made outfit. Preview it, then press EQUIP. You can still swap single pieces afterwards.';
      BUNDLES.concat(rwTiers().map(rwBundle)).forEach((bd) => {
        const rl = bd.L || 0, lock = rl && level() < rl, L = cleanLook(bd.set), sel = cuEq(cu.pend, L), eq = !lock && cuEq(S.look, L);
        card(bd.name + (rl ? ' (' + rwTheme(rl).r + ')' : ''), 'linear-gradient(90deg,' + [L.helm, L.upper, L.pants, L.boots].map((v, i) => hx([ITEM_SW.helm, ITEM_SW.upper, ITEM_SW.pants, ITEM_SW.boots][i][v])).join(',') + ')', lock ? 'LOCKED - reach level ' + rl : (eq ? 'EQUIPPED' : (sel ? 'PREVIEWING' : (rl ? 'CLAIMED' : ''))), sel, eq,
          () => { cu.pend = L; buildCustomize(); }, false);
      });
    } else {
      const cat = cu.tab; $('cuHint').textContent = 'Pick one piece per category - mix pieces from different sets, then press EQUIP.';
      rwTiers().forEach((L) => rwReg('rw' + rwEnc(L)));
      Object.keys(OUTFIT[cat]).sort((a, b) => (rwParse(a) || 0) - (rwParse(b) || 0)).forEach((id) => {
        const sel = cu.pend[cat] === id, eq = S.look[cat] === id, rl = rwParse(id), lock = rl && level() < rl;
        if (rl && rl > Math.max(200, Math.floor(level() / 20) * 20 + 20)) return;
        card(OUTFIT[cat][id], hx(ITEM_SW[cat][id]), lock ? 'LOCKED - reach level ' + rl : (eq ? 'EQUIPPED' : (sel ? 'PREVIEWING' : (rl ? 'CLAIMED' : ''))), sel, eq, () => { cu.pend[cat] = id; buildCustomize(); }, false);
      });
    }
    const dirty = !cuEq(cu.pend, S.look);
    const lk = lockedIn(cu.pend), arNow = armorOf(S.look), arNew = armorOf(cu.pend, true);
    $('cuEquip').disabled = !dirty || !!lk; $('cuEquip').textContent = lk ? 'LOCKED' : 'EQUIP'; $('cuDefault').disabled = isDefaultLook(S.look) && !dirty;
    $('cuName').textContent = (dirty ? 'PREVIEW: ' : 'EQUIPPED: ') + OUTFIT_CATS.map(([k]) => OUTFIT[k][cu.pend[k]]).join(' / ');
    $('cuName').classList.toggle('prev', dirty);
    const ae = $('cuArmor'); if (ae) { const d = Math.round((arNew - arNow) * 10) / 10; ae.innerHTML = ''; const l1 = document.createElement('div'); l1.textContent = (lk ? 'LOCKED - reach level ' + lk + ' to equip.  ' : '') + 'ARMOR: ' + arNew + '%' + (dirty ? '  (now ' + arNow + '%, ' + (d >= 0 ? '+' : '') + d + '%)' : ''); const l2 = document.createElement('div'); l2.className = 'sm2'; l2.textContent = 'Armor cuts damage taken in Player vs Robot (max ' + ARMOR_MAX + '%). Online 1v1 uses equal armor for everyone.'; ae.append(l1, l2); }
    try { cuPaintPreview(); } catch (e) { /* preview is optional */ }
  }
  $('cuEquip').onclick = () => { S.look = cleanLook(cu.pend, true); save(); BR.refresh(); toast('Outfit equipped'); buildCustomize(); };
  $('cuDefault').onclick = () => { cu.pend = Object.assign({}, DEFAULT_LOOK); S.look = Object.assign({}, DEFAULT_LOOK); save(); BR.refresh(); buildCustomize(); };
  function buildStats() {
    const st = S.stats, done = [st.wins >= 1, st.matches >= 5, st.sniperWins >= 1];
    const names = ['Win your first match', 'Play 5 matches', 'Win a match with the Sniper Rifle'];
    $('statlist').textContent = ['Matches played: ' + st.matches, 'Wins: ' + st.wins, 'Losses: ' + st.losses,
      'Armor (Player vs Robot): ' + armorOf(S.look) + '%  (reward bundles only, max ' + ARMOR_MAX + '%)\n' + 'Player level: ' + level() + '  (XP ' + (S.xp - xpTotal(level() - 1)) + ' / ' + xpNeed(level()) + ' to level ' + (level() + 1) + ')', 'Challenges completed: ' + done.filter(Boolean).length + ' / 3']
      .concat(names.map((n, i) => (done[i] ? '[x] ' : '[ ] ') + n))
      .concat(['Rocket Launcher: ' + (rocketUnlocked() ? 'UNLOCKED' : 'locked - win vs the robot on IMPOSSIBLE on ' + ROCKET_NEED + ' different maps (' + rocketDone() + ' / ' + ROCKET_NEED + ')')])
      .concat(['Skins unlocked: ' + SKINS.filter((k) => level() >= k.lvl).length + ' / ' + SKINS.length]).join('\n');
  }
  $('btnCustomize').onclick = () => { cu.pend = Object.assign({}, S.look); buildCustomize(); $('customize').hidden = false; };
  $('btnStats').onclick = () => { buildStats(); $('stats').hidden = false; };
  $('cMale').onclick = () => { S.gender = 'male'; save(); refreshUI(); BR.refresh(); buildCustomize(); };
  $('cFemale').onclick = () => { S.gender = 'female'; save(); refreshUI(); BR.refresh(); buildCustomize(); };

  // One place that clears every movement/fire input (keyboard, touch pads, mouse). Called on blur, tab hide, pause/resume, scene start/shutdown, round start, touch release.
  function resetInput(sc) {
    T.left = T.right = T.jump = T.fire = T.afire = 0; T.jumpEdge = false; T.reloadEdge = false; M.down = false; M.latch = false; TC.reset();
    document.querySelectorAll('#touch [data-k].on').forEach((b) => b.classList.remove('on'));
    try { const s2 = sc || (game && game.scene.getScene('Arena')); if (s2 && s2.input && s2.input.keyboard) s2.input.keyboard.resetKeys(); } catch (e) { /* ignore */ }
  }
  window.addEventListener('blur', () => resetInput());
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetInput(); });
  window.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') releaseTouch(e); }, true);
  window.addEventListener('pointercancel', (e) => releaseTouch(e), true);
  window.addEventListener('touchend', (e) => { if (!e.touches.length) { T.left = T.right = T.jump = T.fire = T.afire = 0; document.querySelectorAll('#touch [data-k].on').forEach((b) => b.classList.remove('on')); } }, true);
  window.addEventListener('touchcancel', () => { T.left = T.right = T.jump = T.fire = T.afire = 0; document.querySelectorAll('#touch [data-k].on').forEach((b) => b.classList.remove('on')); }, true);
  function releaseTouch(e) { const b = tpid.get(e.pointerId); if (b) { tpid.delete(e.pointerId); T[b.dataset.k] = 0; b.classList.remove('on'); } }
  let paused = false;
  function setPause(p) { paused = p; resetInput(); AUD.setPaused(p); $('pause').hidden = !p; if (p) plRelease(); else plRequest(); if (game && !BR.mpLive) { if (p) game.scene.pause('Arena'); else game.scene.resume('Arena'); } }   // a live online match never freezes (the opponent keeps playing)
  $('pResume').onclick = () => setPause(false);
  $('pLobby').onclick = () => BR.go('Lobby');
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('ingame') && !BR.over && !BR.selecting) { if (performance.now() - PL.lostAt < 250) return; setPause(!paused); } });   // (the same ESC that just released the lock has already paused)

  refreshUI(); XPS.paint();
  if (!S.name) openProfile(true);

  // =====================  Procedural art (original cartoon style)  =====================
  const shade = (c, f) => {
    const r = Math.min(255, Math.floor(((c >> 16) & 255) * f)), g = Math.min(255, Math.floor(((c >> 8) & 255) * f)), b = Math.min(255, Math.floor((c & 255) * f));
    return (r << 16) | (g << 8) | b;
  };
  const SKIN_M = 0x8d5b3d, SKIN_F = 0x9a6446, DARK = 0x2a2a3a;
  const lookId = () => ensureLook(lookIdFor(gl(), skinIdx(), S.look));

  // soft = outline width in art units for characters / weapons (thin, and tinted from each part's own colour instead of near-black).
  // Without it (maps, platforms, crates) the original thick OUT outline is kept so existing maps are unchanged.
  function pen(g, k, o, soft, flat) {
    const lw = (soft || 1.7) * k, oc = (c) => (soft ? shade(c, 0.4) : OUT), oa = soft ? 0.85 : 1;
    return {
      rr(x, y, w, h, r, c) {
        r = Math.min(r, w / 2, h / 2); g.fillStyle(c, 1); g.lineStyle(lw, oc(c), oa);
        g.fillRoundedRect((x + o) * k, (y + o) * k, w * k, h * k, r * k); g.strokeRoundedRect((x + o) * k, (y + o) * k, w * k, h * k, r * k);
      },
      // shaded rounded rectangle: base colour, darker lower band, light top streak, then a clean outline
      rrs(x, y, w, h, r, c) {
        r = Math.min(r, w / 2, h / 2);
        const X = (x + o) * k, Y = (y + o) * k, Wd = w * k, Ht = h * k, R = r * k;
        g.fillStyle(c, 1); g.fillRoundedRect(X, Y, Wd, Ht, R);
        if (!flat) g.fillStyle(shade(c, 0.74), 1); if (!flat) g.fillRoundedRect(X, Y + Ht * 0.6, Wd, Ht * 0.4, { tl: 0, tr: 0, bl: R, br: R });
        if (flat) { g.fillStyle(shade(c, 0.84), 1); g.fillRoundedRect(X + 0.5 * k, Y + Ht * 0.72, Wd - 1 * k, Ht * 0.28, { tl: 0, tr: 0, bl: R, br: R }); }
        else { g.fillStyle(shade(c, 1.3), 1); g.fillRoundedRect(X + R * 0.55 + 0.4 * k, Y + 0.55 * k, Math.max(0.6 * k, Wd - R * 1.1 - 0.8 * k), Math.max(0.6 * k, Ht * 0.14), 0.4 * k); }
        g.lineStyle(lw, oc(c), oa); g.strokeRoundedRect(X, Y, Wd, Ht, R);
      },
      ci(x, y, r, c) { g.fillStyle(c, 1); g.lineStyle(lw, oc(c), oa); g.fillCircle((x + o) * k, (y + o) * k, r * k); g.strokeCircle((x + o) * k, (y + o) * k, r * k); },
      dot(x, y, r, c) { g.fillStyle(c, 1); g.fillCircle((x + o) * k, (y + o) * k, r * k); },
      poly(pts, c) { const P = pts.map(([x, y]) => ({ x: (x + o) * k, y: (y + o) * k })); g.fillStyle(c, 1); g.lineStyle(lw, oc(c), oa); g.fillPoints(P, true); g.strokePoints(P, true); },
      ln(x1, y1, x2, y2, c, w) { g.lineStyle(w * k, c, 1); g.lineBetween((x1 + o) * k, (y1 + o) * k, (x2 + o) * k, (y2 + o) * k); }
    };
  }
  const CHAR_LW = 0.6, GUN_LW = 0.6;                 // outline widths (was 1.7 for everything)

  // ---- Outfit pieces (cosmetic only). Each category can be mixed freely; 'default' / 'none' = the original skin-coloured look ----
  const OUTFIT = {
    helm:  { default: 'Operative Hair', rift: 'Rift Helm', cap: 'Scout Cap', hard: 'Site Hardhat', beanie: 'Frost Beanie', visor: 'Strike Visor', band: 'Red Headband', none: 'Bare Head' },
    upper: { default: 'Rift Armor', jacket: 'Field Jacket', hoodie: 'Street Hoodie', tee: 'Tactical Tee', racer: 'Racer Jacket', ember: 'Ember Plate' },
    pants: { default: 'Rift Pants', cargo: 'Cargo Khaki', denim: 'Blue Denim', black: 'Black Ops', camo: 'Woodland Camo', crimson: 'Crimson Track' },
    boots: { default: 'Rift Boots', sneaker: 'White Sneakers', combat: 'Combat Boots', hitop: 'Hi-Top Flames', rain: 'Yellow Rain Boots', steel: 'Steel Runners' },
    acc:   { none: 'None', shades: 'Sunglasses', eyepatch: 'Eyepatch', headset: 'Comm Headset', scarf: 'Red Scarf', mask: 'Face Mask' }
  };
  const OUTFIT_CATS = [['helm', 'HEADGEAR'], ['upper', 'UPPER'], ['pants', 'PANTS'], ['boots', 'FOOTWEAR'], ['acc', 'ACCESSORIES']];
  const DEFAULT_LOOK = { helm: 'default', upper: 'default', pants: 'default', boots: 'default', acc: 'none' };
  const BUNDLES = [
    { id: 'scout',    name: 'Desert Scout', set: { helm: 'cap',    upper: 'jacket', pants: 'cargo',   boots: 'combat',  acc: 'scarf' } },
    { id: 'nightops', name: 'Night Ops',    set: { helm: 'visor',  upper: 'ember',  pants: 'black',   boots: 'steel',   acc: 'mask' } },
    { id: 'racer',    name: 'Street Racer', set: { helm: 'band',   upper: 'racer',  pants: 'crimson', boots: 'hitop',   acc: 'shades' } },
    { id: 'frost',    name: 'Frost Ranger', set: { helm: 'beanie', upper: 'hoodie', pants: 'denim',   boots: 'combat',  acc: 'headset' } },
    { id: 'site',     name: 'Site Boss',    set: { helm: 'hard',   upper: 'tee',    pants: 'camo',    boots: 'rain',    acc: 'eyepatch' } },
    { id: 'ember',    name: 'Ember Guard',  set: { helm: 'default', upper: 'racer', pants: 'black',   boots: 'steel',   acc: 'scarf' } }
  ];
  // Anything that is not a known item id (saved data, or an opponent's data from the network) falls back to the default piece.
  const cleanLook = (l, mine) => { const o = {}; Object.keys(DEFAULT_LOOK).forEach((k) => { const v = l && typeof l === 'object' && typeof l[k] === 'string' ? l[k] : ''; o[k] = v && (Object.prototype.hasOwnProperty.call(OUTFIT[k], v) || rwReg(v)) && !(mine && rwLocked(v)) ? v : DEFAULT_LOOK[k]; }); return o; };
  const lookKey = (l) => Object.keys(DEFAULT_LOOK).map((k) => l[k]).join(',');
  const isDefaultLook = (l) => lookKey(l) === lookKey(DEFAULT_LOOK);
  const UPPER_C = { jacket: 0x5b6b3a, hoodie: 0x6f7a8e, tee: 0xeee6d2, racer: 0xc9302c, ember: 0x30323f };
  const PANTS_C = { cargo: 0xb49a64, denim: 0x3e63a8, black: 0x25262f, camo: 0x4f6b3a, crimson: 0xb52a3a };
  const BOOT_C = {
    default: { c: 0x7d8271, sole: 0x3a3d32, lace: 0x4a4d3e }, sneaker: { c: 0xf1f1f5, sole: 0xd23a3a, lace: 0xb8c0d8 },
    combat: { c: 0x6b4a2b, sole: 0x2b1f14, lace: 0xd8c8a0, tall: 1 }, hitop: { c: 0xe8641a, sole: 0xf6f0e0, lace: 0x2b2f45, tall: 1 },
    rain: { c: 0xf0c020, sole: 0x6b5a10, lace: 0xf0c020, tall: 1 }, steel: { c: 0x9aa3b8, sole: 0x3a4156, lace: 0x27e8ff }
  };
  const HAIR_M = 0x2e1d14, HAIR_F = 0x2e1d14;
  const ITEM_SW = {
    helm: { default: 0x5a3a28, rift: 0x5b6fe0, cap: 0xc23b2e, hard: 0xf2b81c, beanie: 0x2fa7a0, visor: 0x6f7790, band: 0xd23a3a, none: 0x4a2f1a },
    upper: Object.assign({ default: 0x1a6bff }, UPPER_C), pants: Object.assign({ default: 0x17489a }, PANTS_C),
    boots: Object.fromEntries(Object.keys(BOOT_C).map((k) => [k, BOOT_C[k].c])),
    acc: { none: 0x6b7596, shades: 0x14142a, eyepatch: 0x14142a, headset: 0x2b2f45, scarf: 0xd23a3a, mask: 0x23243a }
  };
  // ---- Milestone reward bundles (cosmetic only, never sold): one bundle every 20 levels, the pattern simply continues beyond level 200 ----
  // A reward piece id is 'rw' + the unlock level written with letters (a=0 ... j=9), e.g. level 20 = 'rwca'. Every category (head, upper, pants, boots, accessory) has one.
  const RW_TIERS = {
    20:  { n: 'Azure Vanguard',     r: 'RARE',                c: [0x2f6fe0, 0xdfeaff, 0x27e8ff] },
    40:  { n: 'Crimson Warden',     r: 'EXCLUSIVE',           c: [0xb0242f, 0xffd6c0, 0xff7a3a] },
    60:  { n: 'Violet Phantom',     r: 'EPIC',                c: [0x6a3fc8, 0xe0d0ff, 0xc77dff] },
    80:  { n: 'Emerald Reaper',     r: 'SPECIAL ELITE',       c: [0x1f9a5a, 0xd2ffe2, 0x7dff9b] },
    100: { n: 'Golden Sovereign',   r: 'LEGENDARY',           c: [0xd9a21b, 0xfff2b8, 0xffe14a] },
    120: { n: 'Obsidian Ember',     r: 'EXCLUSIVE',           c: [0x1d1d27, 0xff8a1f, 0xff4a1f] },
    140: { n: 'Cyan Circuit',       r: 'ADVANCED RARE',       c: [0x12a3b8, 0x0b2a38, 0x7dfcff] },
    160: { n: 'Rose Mirage',        r: 'SPECIAL COLLECTOR',   c: [0xd9708f, 0xffe4ec, 0xffd1a0] },
    180: { n: 'Storm Titan',        r: 'ELITE',               c: [0x56627d, 0xcfd8ee, 0xf6e65a] },
    200: { n: 'Prismatic Overlord', r: 'LEGENDARY COLLECTOR', c: [0xe8e8f4, 0x7a5cff, 0xff5cd0] }
  };
  const rwEnc = (L) => String(L).replace(/\d/g, (d) => 'abcdefghij'[d]);
  const rwParse = (id) => { const m = typeof id === 'string' && /^rw([a-j]{2,6})$/.exec(id); if (!m) return 0; const L = +m[1].replace(/[a-j]/g, (c) => 'abcdefghij'.indexOf(c)); return L >= 20 && L <= 100000 && L % 20 === 0 && rwEnc(L) === m[1] ? L : 0; };
  const hsl = (h, sa, li) => { h = ((h % 360) + 360) % 360; const a = sa * Math.min(li, 1 - li), f = (n) => { const k = (n + h / 30) % 12; return li - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return (Math.round(f(0) * 255) << 16) | (Math.round(f(8) * 255) << 8) | Math.round(f(4) * 255); };
  const RW_MORE = ['Apex', 'Mythic', 'Eternal', 'Cosmic', 'Celestial', 'Infinite'], RW_RAR = ['MYTHIC', 'ASCENDANT', 'ETERNAL', 'COSMIC', 'CELESTIAL', 'INFINITE'];
  const rwTheme = (L) => {
    const t = RW_TIERS[L], idx = L / 20;
    if (t) return { L, n: t.n, r: t.r, c1: t.c[0], c2: t.c[1], c3: t.c[2], v: idx % 5 };
    const h = (L * 47) % 360, k = (idx - 11) % 6;
    return { L, n: RW_MORE[k] + ' Class ' + L, r: RW_RAR[k] + ' COLLECTOR', c1: hsl(h, 0.62, 0.42), c2: hsl(h + 40, 0.5, 0.88), c3: hsl(h + 160, 0.9, 0.62), v: idx % 5 };
  };
  const RW_PIECE = { helm: 'Helm', upper: 'Armor', pants: 'Pants', boots: 'Boots', acc: 'Mantle' };
  const rwLocked = (id) => { const L = rwParse(id); return !!L && level() < L; };
  const rwReg = (id) => {                                   // makes the lists know this reward piece (once); false when the id is not a valid reward piece
    const L = rwParse(id); if (!L) return false;
    if (OUTFIT.helm[id]) return true;
    const t = rwTheme(L);
    Object.keys(RW_PIECE).forEach((k) => { OUTFIT[k][id] = t.n + ' ' + RW_PIECE[k]; });
    UPPER_C[id] = t.c1; PANTS_C[id] = shade(t.c1, 0.8);
    BOOT_C[id] = { c: shade(t.c1, 0.9), sole: t.c2, lace: t.c3, tall: 1 };
    ITEM_SW.helm[id] = t.c1; ITEM_SW.upper[id] = t.c1; ITEM_SW.pants[id] = shade(t.c1, 0.8); ITEM_SW.boots[id] = shade(t.c1, 0.9); ITEM_SW.acc[id] = t.c3;
    return true;
  };
  const rwTiers = () => { const top = Math.max(200, Math.floor(level() / 20) * 20 + 20), a = []; for (let L = 20; L <= top; L += 20) a.push(L); return a; };   // all of 20-200, then up to the next one you can reach
  const rewardsAt = (L) => (L >= 20 && L % 20 === 0 ? [{ id: 'rw' + rwEnc(L), L, name: rwTheme(L).r + ' - ' + rwTheme(L).n.toUpperCase() + ' BUNDLE (LEVEL ' + L + ')' }] : []);
  // ---- Armor: ONLY milestone reward pieces carry armor (free / normal cosmetics always give 0). Each reward piece gives a fifth of its bundle's armor; the total is capped. ----
  const ARMOR_MAX = 30;                                     // percent of damage removed at most: nobody can become invincible
  const rwArmor = (L) => Math.min(ARMOR_MAX, 2 + 2 * (L / 20));   // level 20 bundle 4%, 40: 6%, 60: 8% ... 200: 22%, 280 and beyond: 30% (the cap)
  const armorOf = (look, preview) => { let a = 0; Object.keys(RW_PIECE).forEach((k) => { const L = rwParse(look && look[k]); if (L && (preview || level() >= L)) a += rwArmor(L) / 5; }); return Math.min(ARMOR_MAX, Math.round(a * 10) / 10); };
  const lockedIn = (look) => { let m = 0; Object.keys(RW_PIECE).forEach((k) => { const L = rwParse(look && look[k]); if (L && level() < L) m = Math.max(m, L); }); return m; };
  const rwBundle = (L) => { const id = 'rw' + rwEnc(L); rwReg(id); return { id, name: rwTheme(L).n, L, set: { helm: id, upper: id, pants: id, boots: id, acc: id } }; };
  // Online: the match service only knows the original pieces (the backend list is unchanged), so opponents see the closest original piece for a reward piece. Your own screen always shows the real one.
  const RW_FB = { helm: ['rift', 'cap', 'hard', 'beanie', 'visor'], upper: ['racer', 'ember', 'jacket', 'hoodie', 'tee'], pants: ['crimson', 'black', 'camo', 'denim', 'cargo'], boots: ['hitop', 'steel', 'combat', 'sneaker', 'rain'], acc: ['scarf', 'mask', 'headset', 'shades', 'eyepatch'] };
  const netLook = (l) => { const o = {}; Object.keys(DEFAULT_LOOK).forEach((k) => { const L = rwParse(l[k]); o[k] = L ? RW_FB[k][(L / 20) % 5] : l[k]; }); return o; };
  { for (let L = 20; L <= level() && L <= 100000; L += 20) { const id = 'rw' + rwEnc(L); if (!S.rw.includes(id) && S.rw.length < 5000) S.rw.push(id); } }   // bundles you already earned count as claimed (older saves)
  S.look = cleanLook(S.look, true);   // an unknown or still-locked piece in the saved outfit falls back to the default piece
  // Textures for a look are made on demand: id = gender + skin index, plus '|helm,upper,pants,boots,acc' when the outfit is not the default.
  // The default outfit keeps the original ids ('M0', 'F2' ...), which BootScene already builds. Used for you, and for an opponent's outfit sent by the match service.
  const lookIdFor = (G, skinI, look) => { const l = cleanLook(look); return G + skinI + (isDefaultLook(l) ? '' : '|' + lookKey(l)); };
  function ensureLook(id) {
    const T = game.textures;
    if (T.exists('t' + id)) return id;
    const m = /^([MF])(\d)(?:\|([a-z,]*))?$/.exec(id);
    if (!m || !SKINS[+m[2]]) return ensureLook('M0');
    const parts = m[3] ? m[3].split(',') : [], ap = cleanLook(m[3] ? Object.fromEntries(Object.keys(DEFAULT_LOOK).map((k, i) => [k, parts[i]])) : null);
    const kind = m[1] === 'M' ? 'male' : 'female', pal = SKINS[+m[2]][m[1]], g = game.scene.scenes[0].make.graphics({ x: 0, y: 0, add: false });
    const tex = (key, w, h, k, fn) => { g.clear(); fn(); g.generateTexture(key, Math.ceil(w * k), Math.ceil(h * k)); };
    ['n', 'b', 'h', 'w'].forEach((st) => tex('h' + id + st, 34, 32, 4, () => drawHead(g, 4, kind, pal, st, ap)));
    tex('t' + id, 26, 26, 4, () => drawTorso(g, 4, kind, pal, ap));
    tex('u' + id, 13, 13, 4, () => drawThigh(g, 4, kind, pal, ap));
    tex('k' + id, 14, 15, 4, () => drawShin(g, 4, kind, pal, ap));
    tex('a' + id, 20, 11, 4, () => drawArm(g, 4, kind, pal, ap));
    g.destroy(); return id;
  }
  const dropLook = (id) => { if (id && id.indexOf('|') > 0) ['hn', 'hb', 'hh', 'hw', 't', 'u', 'k', 'a'].forEach((p) => { const k = (p.length === 2 ? 'h' + id + p[1] : p + id); if (game.textures.exists(k)) game.textures.remove(k); }); };

  // st: n normal, b blink, h hurt, w win
  function drawHead(g, k, kind, pal, st, ap) {
    ap = ap || DEFAULT_LOOK;
    const { rr, rrs, ci, dot, ln, poly } = pen(g, k, 2, CHAR_LW, true), acc = pal[1], hel = pal[2], ink = OUT;
    if (kind === 'robot') {
      const eye = st === 'h' ? 0xffffff : 0xff3355;
      ln(15, 4, 15, 1.6, 0x4b566b, 1.5); ci(15, 1.3, 1.5, eye);                                              // antenna
      rrs(2, 3, 26, 23.5, 9, 0x8997b0); rrs(0.5, 11, 4, 8, 2, 0x4b566b); rrs(25.5, 11, 4, 8, 2, 0x4b566b);   // head + ear plates
      rr(5, 9.5, 20, 11, 4, 0x1b1f33);                                                                         // visor glass
      if (st === 'b') { ln(8, 15, 13, 15, eye, 1.6); ln(17, 15, 22, 15, eye, 1.6); }
      else { ci(11, 15, 2.5, eye); ci(19.5, 15, 2.5, eye); dot(10.3, 14.1, 0.8, 0xffffff); dot(18.8, 14.1, 0.8, 0xffffff); }
      ln(6.5, 11.3, 12, 11.3, 0x56607a, 1.1);                                                                  // glass glint
      rrs(9, 22, 12, 3, 1.2, 0x4b566b); [11.5, 14.5, 17.5].forEach((x) => ln(x, 22.3, x, 24.7, ink, 0.8));    // mouth grille
      return;
    }
    const male = kind === 'male', skin = male ? SKIN_M : SKIN_F, hair = male ? HAIR_M : HAIR_F, hm0 = ap.helm, fc = 0x2b211c;
    const masked = ap.acc === 'mask';                                                          // face mask is an optional accessory only
    if (!male && (hm0 === 'default' || hm0 === 'cap' || hm0 === 'band' || hm0 === 'none')) {   // simple ponytail behind the head
      if (hm0 === 'default') poly([[3.8, 9], [-1.5, 12.5], [-1.7, 20], [0.5, 23.5], [2.6, 17], [5.2, 12.5]], hair);
      else poly([[4.5, 3], [-1.6, 7.5], [-1.9, 16.5], [0.4, 21.5], [2.4, 14], [5.6, 9]], hair);
    }
    rr(10.5, 23, 10, 6, 2.5, shade(skin, 0.88));                                           // neck
    rr(5, 11, 21, 15.5, 5, skin);                                                          // face: one flat shape, one outline
    if (male && !masked) rr(6, 22.4, 19, 4.4, 2, 0x3a2618);                                // short beard (flat)
    if (st === 'b') { ln(13.4, 19, 16.9, 19, fc, 1.1); ln(18.4, 19, 21.9, 19, fc, 1.1); }
    else if (st === 'h') { ln(13.4, 17.6, 16.9, 20.6, fc, 1); ln(16.9, 17.6, 13.4, 20.6, fc, 1); ln(18.4, 17.6, 21.9, 20.6, fc, 1); ln(21.9, 17.6, 18.4, 20.6, fc, 1); }
    else if (st === 'w') { ln(13.4, 19.6, 15.2, 17.8, fc, 1.1); ln(15.2, 17.8, 17.0, 19.6, fc, 1.1); ln(18.4, 19.6, 20.2, 17.8, fc, 1.1); ln(20.2, 17.8, 22.0, 19.6, fc, 1.1); }
    else {
      g.fillStyle(fc, 1); [[15.2, 19.2], [20.2, 19.2]].forEach(([x, y]) => g.fillEllipse((x + 2) * k, (y + 2) * k, 2.3 * k, 3.1 * k));   // small plain eyes
      ln(13.2, 15.9, 17.2, 15.9, fc, 0.9); ln(18.4, 15.9, 22.2, 15.9, fc, 0.9);                    // simple brows
    }
    if (st === 'h') dot(17.4, 25, 1.4, 0x4a1020);
    else if (st === 'w') { ln(14.4, 24, 16.9, 25.4, fc, 1.1); ln(16.9, 25.4, 19.9, 24, fc, 1.1); }
    else if (!masked) ln(14.8, 24.4, 19.8, 24.4, male ? 0xe8d8c8 : 0x4a2418, 1.1);          // one short mouth line
    // headgear (slimmer than before) + accessory, chosen by the equipped outfit
    const strap = 0x2b3324, hm = ap.helm;
    const RL = rwParse(hm), RT = RL ? rwTheme(RL) : null;
    if (RT) {                                                                                  // milestone reward helmet: tier colours, trim band, glow visor + one crest by tier
      rrs(2.2, 0.8, 25.6, 12.8, 9, RT.c1); rrs(1.2, 9, 27.6, 3.6, 1.8, shade(RT.c1, 0.7)); rrs(1.4, 9.8, 5.6, 9, 2.6, shade(RT.c1, 0.82)); dot(4.2, 14, 0.9, RT.c3);
      ln(4, 19, 10, 26, strap, 1.1); rr(3, 5.2, 24, 1.6, 0.8, RT.c2);
      rrs(11, 5.4, 17, 4.6, 2.2, 0x14182c); ln(13, 7.7, 26, 7.7, RT.c3, 1.4);
      if (RT.v === 0) poly([[11, 1.4], [15, -3.6], [19, 1.4]], RT.c2);                          // fin crest
      else if (RT.v === 1) { poly([[5, 3], [1.5, -3], [9, 1.6]], RT.c2); poly([[25, 3], [28.5, -3], [21, 1.6]], RT.c2); }   // horns
      else if (RT.v === 2) { g.lineStyle(1.3 * k, RT.c3, 1); g.strokeEllipse(15 * k + 2 * k, -1 * k + 2 * k, 17 * k, 4.6 * k, 24); }   // halo
      else if (RT.v === 3) { ln(9, 2, 6.5, -3.5, RT.c2, 1.1); ci(6.5, -3.8, 1.4, RT.c3); ln(21, 2, 23.5, -3.5, RT.c2, 1.1); ci(23.5, -3.8, 1.4, RT.c3); }   // twin antennae
      else { [8, 12, 16, 20].forEach((x, i) => poly([[x - 1.6, 2.2], [x, -2.4 - (i % 2) * 1.4], [x + 1.6, 2.2]], RT.c2)); }   // spikes
    } else if (hm === 'default') {                                                             // plain rounded green helmet: dome + one darker brim band
      rr(1.2, 0.4, 27.6, 12.6, 9, hel); rr(0.8, 9, 28.4, 3.8, 1.9, shade(hel, 0.8));
      rr(1.6, 10.2, 4.6, 7, 2.2, shade(hel, 0.8)); ln(5.4, 17, 9.5, 24.5, strap, 0.9);        // ear flap + chin strap
    } else if (hm === 'rift') {
      rrs(2.5, 1, 25, 12.5, 9, hel);                                                          // helmet dome
      rrs(1.5, 9, 27, 3.8, 1.9, shade(hel, 0.72));                                            // brim
      rrs(1.5, 9.8, 5.5, 9.5, 2.6, shade(hel, 0.85)); dot(4.2, 14, 0.8, 0x9aa3d8);            // ear guard
      ln(4, 19, 10, 26, strap, 1.1); ln(10, 26, 22, 26.6, strap, 1);                          // chin strap
      ln(3, 6.6, 27, 6.6, strap, 1.1); rrs(15.5, 2.6, 10, 5.2, 2.6, 0x1b1f33); rr(17, 3.6, 4.6, 2.2, 1.1, acc);   // goggle strap + goggles
      rrs(6.5, 2, 4, 6.5, 1.8, acc);                                                          // rear stripe
    } else if (hm === 'cap') {
      rrs(3, 6, 24, 7, 3, hair);                                                              // hair under the cap
      rrs(3.5, 1.4, 23, 10.5, 8.5, 0xc23b2e); rrs(15, 8.4, 15, 3, 1.4, 0x8f2a20); dot(15, 2.6, 1.1, 0xf2d6c4);   // cap + peak + button
      ln(6, 6.4, 24, 6.4, 0xe9c9a8, 0.9);
    } else if (hm === 'hard') {
      rrs(2.5, 1.4, 25, 11.8, 9, 0xf2b81c); rrs(12.2, 0.2, 5.6, 5.6, 2, 0xd89a10); rrs(1, 9, 28, 3.2, 1.6, 0xd89a10);   // dome + ridge + brim
      ln(5, 5.6, 25, 5.6, 0xffe38a, 0.9);
    } else if (hm === 'beanie') {
      rrs(3, 1.8, 24, 11.5, 8.5, 0x2fa7a0); rrs(2.4, 8.6, 25.2, 4.2, 2, 0x1f7f7a); ci(15, 1.4, 2.6, 0xf4f4f4);   // knit + cuff + pom
      [7, 11, 15, 19, 23].forEach((x) => ln(x, 3.6, x, 8, 0x1f7f7a, 0.7));
    } else if (hm === 'visor') {
      rrs(2.5, 1, 25, 12.5, 9, 0x6f7790); rrs(1.5, 9.2, 27, 3.2, 1.6, 0x4b526b); rrs(12, 5.8, 16.5, 5.2, 2.2, 0x27e8ff); ln(14, 6.8, 26, 6.8, 0xcff9ff, 0.9);   // helmet + glow visor band
      rrs(1.5, 9.8, 5.5, 8.5, 2.6, 0x59607a);
    } else if (hm === 'band') {
      rrs(3, 1.6, 24, 11.5, 8.5, hair); rr(2.6, 7.2, 25, 3, 1.3, 0xd23a3a); ln(2.6, 8.4, -0.8, 12.5, 0xd23a3a, 1.8); ln(2.6, 9, -0.4, 14, 0xb02a2a, 1.6);   // hair + headband + tails
    } else {
      rrs(3, 1.6, 24, 11.5, 8.5, hair);                                                       // bare head: hair only
      if (male) ln(6, 5, 24, 4.4, shade(hair, 1.5), 0.9);
    }
    if (masked) { rrs(7.4, 22.2, 19.4, 5.8, 2.6, 0x22232f); ln(7.6, 23.4, 5, 21.6, 0x22232f, 1); ln(13, 24.4, 21, 24.4, 0x3a3d52, 0.7); }   // face mask under the eyes
    if (ap.acc === 'shades') { rr(9.2, 17.6, 8.2, 5, 2.2, 0x14142a); rr(18.4, 17.6, 8.2, 5, 2.2, 0x14142a); ln(17.4, 19.6, 18.5, 19.6, 0x14142a, 1.2); ln(10.4, 18.6, 13, 18.6, 0x6a74b8, 0.9); ln(19.6, 18.6, 22.2, 18.6, 0x6a74b8, 0.9); }
    else if (ap.acc === 'eyepatch') { ln(4, 13.5, 27, 17, 0x14142a, 1.2); rr(18.2, 17, 8.6, 6.6, 2.6, 0x14142a); }
    else if (rwParse(ap.acc)) { const T = rwTheme(rwParse(ap.acc)); ln(6, 17.5, 7.5, 9, T.c2, 1.3); ci(6, 19.4, 3.2, shade(T.c1, 0.7)); dot(6, 19.4, 1.3, T.c3); ln(6.6, 22.2, 11, 25.6, T.c2, 0.9); }   // reward earpiece
    else if (ap.acc === 'headset') { ln(6, 17.5, 7.5, 7, 0x2b2f45, 1.4); ci(6, 19.4, 3.4, 0x2b2f45); dot(6, 19.4, 1.2, 0x27e8ff); ln(6.6, 22.5, 12.5, 27.8, 0x2b2f45, 1.1); ci(13, 28, 1.4, 0xff8a1f); }
    
  }
  function drawTorso(g, k, kind, pal, ap) {
    ap = ap || DEFAULT_LOOK;
    const { rr, rrs, ci, dot, ln, poly } = pen(g, k, 2, CHAR_LW, true), acc = pal[1];
    if (kind === 'robot') {
      rrs(1, 0, 20, 22, 5, 0x8997b0); rrs(-0.5, 0.8, 5, 5, 2.5, 0x6b7a90); rrs(17.5, 0.8, 5, 5, 2.5, 0x6b7a90);
      rr(4, 3.5, 14, 10, 3, 0x1b1f33); rr(6.5, 6, 9, 2.2, 1, 0xff3355); dot(11, 11.4, 1.5, 0xffb347);
      rrs(1, 16.5, 20, 5.5, 2, 0x4b566b); return;
    }
    const u = ap.upper, uni = u === 'default' ? pal[0] : UPPER_C[u];
    rrs(2, 0, 18, 22, 6.5, uni);
    if (u === 'default') {
      const vest = shade(uni, 1.5);
      rr(2, 0, 18, 22, 6, shade(uni, 0.92));                                                  // dark green shirt
      rr(3, 1, 16, 15.5, 4, vest);                                                            // vest
      rr(5.2, 5, 4.6, 7.4, 1, shade(vest, 0.72)); rr(12.2, 5, 4.6, 7.4, 1, shade(vest, 0.72)); // two chest pockets
      rr(2, 16.8, 18, 4.6, 2, 0x2b2e24);                                                      // belt
    } else if (false) {
      rrs(3.8, 1, 14.4, 13.5, 4.5, shade(uni, 0.68)); ln(11, 2.4, 11, 13.6, acc, 1.2);        // chest armour plate
      ln(6, 6, 9.4, 6, shade(uni, 0.4), 0.9); ln(12.6, 6, 16, 6, shade(uni, 0.4), 0.9); ln(6, 8, 9.4, 8, shade(uni, 0.4), 0.9); ln(12.6, 8, 16, 8, shade(uni, 0.4), 0.9);
      rrs(0.4, 0.4, 5, 5, 2.4, shade(uni, 0.6)); rrs(16.6, 0.4, 5, 5, 2.4, shade(uni, 0.6));   // small shoulder caps
      rrs(7, -1, 8, 3.4, 1.8, shade(uni, 0.55));                                              // collar
      rrs(2, 16.5, 18, 5.5, 2, DARK); rrs(8.2, 17, 5.6, 4.2, 1.2, acc); dot(11, 19.1, 0.8, 0xffffff);   // belt + buckle
    } else if (rwParse(u)) {                                                                    // milestone reward armour: plate, trim, glowing core emblem by tier, shoulder caps, belt
      const T = rwTheme(rwParse(u));
      rrs(3.4, 0.8, 15.2, 15, 4.6, shade(uni, 0.72)); ln(11, 2.4, 11, 14.6, T.c2, 0.9); rrs(0.2, 0.2, 5.4, 5.4, 2.6, shade(uni, 0.62)); rrs(16.4, 0.2, 5.4, 5.4, 2.6, shade(uni, 0.62));
      ln(1.4, 3, 4.4, 3, T.c2, 0.9); ln(17.6, 3, 20.6, 3, T.c2, 0.9); rrs(7, -1.2, 8, 3.4, 1.8, shade(uni, 0.55));
      if (T.v === 0) poly([[11, 5], [14.4, 8.6], [11, 12.2], [7.6, 8.6]], T.c3);               // diamond
      else if (T.v === 1) ci(11, 8.6, 3.2, T.c3);                                               // round core
      else if (T.v === 2) { poly([[6.6, 7], [11, 11.6], [15.4, 7]], T.c3); poly([[6.6, 4], [11, 8.6], [15.4, 4]], T.c2); }   // chevrons
      else if (T.v === 3) { rr(6.4, 7.6, 9.2, 2.2, 1, T.c3); rr(9.9, 4.4, 2.2, 8.6, 1, T.c3); }  // cross
      else { for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * 1.2566; ln(11, 8.6, 11 + 3.6 * Math.cos(a), 8.6 + 3.6 * Math.sin(a), T.c3, 1.1); } dot(11, 8.6, 1.3, T.c2); }   // star burst
      rrs(2, 16.5, 18, 5.5, 2, shade(uni, 0.45)); rrs(8.2, 17, 5.6, 4.2, 1.2, T.c3); dot(11, 19.1, 0.8, T.c2);
    } else if (u === 'jacket') {
      ln(11, 1.5, 11, 19, 0xd7ddc0, 1); rr(4, 6, 5.6, 4.6, 1.2, shade(uni, 0.78)); rr(12.4, 6, 5.6, 4.6, 1.2, shade(uni, 0.78)); dot(6.8, 7, 0.6, 0xd7ddc0); dot(15.2, 7, 0.6, 0xd7ddc0);
      rrs(6.4, -1.2, 9.2, 4, 2, shade(uni, 0.7)); rrs(2, 18.4, 18, 3.6, 1.6, shade(uni, 0.7));  // collar + hem
    } else if (u === 'hoodie') {
      rrs(5.2, -1.4, 11.6, 5.4, 2.8, shade(uni, 0.8)); ln(9.4, 3.6, 9, 8.8, 0xf0f0f0, 0.8); ln(12.6, 3.6, 13, 8.8, 0xf0f0f0, 0.8);   // hood + strings
      rrs(5.4, 12, 11.2, 6, 2.2, shade(uni, 0.85)); rrs(2, 18.6, 18, 3.4, 1.6, shade(uni, 0.7));   // pocket + hem
    } else if (u === 'tee') {
      rrs(6.8, -0.8, 8.4, 3.2, 1.6, 0xd23a3a); rr(4.8, 6.2, 12.4, 2.4, 1, 0xd23a3a); rr(4.8, 9.6, 12.4, 1.6, 0.8, 0xd23a3a);     // neck + chest stripes
      rrs(2, 16.5, 18, 5.5, 2, 0x6b5a3a); rrs(8.2, 17, 5.6, 4.2, 1.2, 0xe0c060);                                                 // belt
    } else if (u === 'racer') {
      rr(10, 1.5, 2.4, 18, 1, 0xffffff); rr(3.4, 4, 3, 13, 1, 0xffffff); rr(15.6, 4, 3, 13, 1, 0xffffff);
      rrs(6.4, -1.2, 9.2, 4, 2, shade(uni, 0.7)); rrs(2, 18.4, 18, 3.6, 1.6, 0x1b1f33);
    } else if (u === 'ember') {
      rrs(3.8, 1, 14.4, 14, 4.5, 0x1d1f2b); ln(6, 3, 16, 3, 0xff8a1f, 1.2); ln(6, 6, 16, 6, 0xff8a1f, 1.2); ln(6, 9, 16, 9, 0xff8a1f, 1.2);
      rrs(0.4, 0.4, 5, 5, 2.4, 0x1d1f2b); rrs(16.6, 0.4, 5, 5, 2.4, 0x1d1f2b); rrs(2, 16.5, 18, 5.5, 2, 0x1d1f2b); dot(11, 19.1, 1, 0xff8a1f);
    }
    if (rwParse(ap.acc)) { const T = rwTheme(rwParse(ap.acc)); rrs(4.2, -2, 13.6, 5.2, 2.4, T.c1); rr(4.8, 0.2, 12.4, 1.2, 0.6, T.c2); rrs(13.6, 2.6, 3.8, 10.5, 1.6, shade(T.c1, 0.8)); dot(15.5, 11.6, 1.1, T.c3); ln(15.5, 4.4, 15.5, 10, T.c2, 0.7); }   // reward mantle + glowing tassel
    if (ap.acc === 'scarf') { rrs(4.6, -1.8, 12.8, 5, 2.4, 0xd23a3a); rrs(13.8, 2.4, 3.4, 9, 1.6, 0xb02a2a); ln(15.5, 5, 15.5, 11, 0xff8a8a, 0.7); }   // scarf + tail
  }
  const pantsCol = (ap, pal) => (ap.pants === 'default' ? shade(pal[0], 0.88) : PANTS_C[ap.pants]);
  function drawThigh(g, k, kind, pal, ap) {
    ap = ap || DEFAULT_LOOK;
    const { rr, rrs, dot, ln } = pen(g, k, 2, CHAR_LW, true), robot = kind === 'robot', c = robot ? 0x8997b0 : pantsCol(ap, pal);
    rrs(1, 0, 7, 9.2, 2.8, c);
    if (robot) return;
    const p = ap.pants;
    if (p === 'default') { rr(2, 3.6, 5, 3.8, 1, shade(c, 0.85)); }
    else if (p === 'cargo') { rr(2, 3.2, 5, 4.4, 1, shade(c, 0.8)); ln(2, 4.6, 7, 4.6, shade(c, 0.55), 0.7); }
    else if (p === 'denim') { ln(2.2, 1, 2.2, 8.6, 0x9fb8e8, 0.7); ln(6.8, 1, 6.8, 8.6, 0x9fb8e8, 0.7); rr(2.4, 2.2, 4.2, 3.2, 1, shade(c, 0.8)); }
    else if (p === 'camo') { [[2.6, 2], [5.4, 4], [3, 6.4], [6, 7.4]].forEach(([x, y]) => dot(x, y, 1.3, 0x2f4527)); dot(4.4, 5.2, 1, 0x8a7a4a); }
    else if (p === 'crimson') { rr(6.6, 0.6, 1.4, 8, 0.6, 0xffffff); }
    else if (p === 'black') { rr(2, 3.4, 5, 3.6, 1, 0x3a3c4c); }
    else if (rwParse(p)) { const T = rwTheme(rwParse(p)); rr(6.4, 0.6, 1.5, 8, 0.6, T.c2); rr(2, 3.4, 4, 3.4, 1, shade(c, 0.78)); dot(4, 5.1, 0.7, T.c3); }
  }
  function drawShin(g, k, kind, pal, ap) {
    ap = ap || DEFAULT_LOOK;
    const { rr, rrs, ln, ci } = pen(g, k, 2, CHAR_LW, true), robot = kind === 'robot', c = robot ? 0x8997b0 : pantsCol(ap, pal), B = robot ? { c: 0x4b566b, sole: 0x555a77, lace: 0x7a86a8 } : BOOT_C[ap.boots];
    rrs(1.3, 0, 6.4, 5.4, 1.8, c);                                                         // lower leg
    if (!robot && ap.pants === 'black') rrs(1.4, -0.9, 6.2, 3.6, 1.8, 0x707486);   // knee pad
    if (ap.pants === 'crimson') rr(6.2, 0, 1.3, 5, 0.6, 0xffffff);
    if (!robot && rwParse(ap.pants)) { const T = rwTheme(rwParse(ap.pants)); rr(6.2, 0, 1.3, 5, 0.6, T.c2); rrs(1.4, -0.9, 6.2, 3.4, 1.8, shade(c, 0.7)); }
    if (!robot && B.tall) rrs(0.9, 1.4, 7.2, 4.8, 1.6, B.c);                                // tall boot shaft
    rrs(-0.2, 3.9, 9.6, 5.5, 2.7, B.c);                                                      // boot
    if (ap.boots !== 'default' || robot) { const lc = B.lace; ln(2.2, 5.4, 6.8, 5.4, lc, 0.8); ln(2.2, 6.8, 6.8, 6.8, lc, 0.8); }   // laces (outfit boots only)
    rr(-0.4, 9, 10, 2, 1, B.sole);    // sole + accent
    if (!robot && rwParse(ap.boots)) { ln(1.8, 4.8, 7.6, 4.8, B.lace, 1); ci(4.4, 7.4, 1.1, B.lace); }   // reward boots: glowing strip + stud
  }
  function drawArm(g, k, kind, pal, ap) {
    ap = ap || DEFAULT_LOOK;
    const { rr, rrs, ln } = pen(g, k, 2, CHAR_LW, true), robot = kind === 'robot', skin = kind === 'female' ? SKIN_F : SKIN_M;
    const u = ap.upper, c = robot ? 0x8997b0 : (u === 'default' ? pal[0] : UPPER_C[u]);
    if (!robot && u === 'tee') { rrs(0, 0.9, 5.6, 5.2, 2.4, c); rrs(4.6, 1.3, 8, 4.4, 2, skin); rrs(11, 1, 5, 5, 2.4, skin); return; }   // short sleeve, bare forearm + hand
    rrs(0, 0.8, 11, 5.4, 2.6, c);
    if (robot) { rrs(5.8, 0.5, 3, 6, 1.2, 0x6b7a90); }
    else if (u === 'default') { }
    else if (u === 'racer') { rr(0.6, 3.2, 10, 0.9, 0.4, 0xffffff); }
    else if (u === 'ember') { ln(6, 1.4, 6, 5.6, 0xff8a1f, 1.1); }
    else if (rwParse(u)) { const T = rwTheme(rwParse(u)); rr(2.4, 3.1, 7, 0.9, 0.4, T.c2); rrs(8.6, 0.9, 2.6, 5.2, 1, shade(c, 0.7)); ln(10, 1.2, 10, 5.8, T.c3, 0.8); }
    else { rrs(8.6, 0.9, 2.6, 5.2, 1, shade(c, 0.7)); }                                     // cuff
    const hc = robot ? 0x4b566b : (u === 'default' ? skin : 0x2a2c3e);
    rrs(9.5, 1, 6.6, 5.2, 2.6, hc);                                 // hand / glove
    if (u !== 'default' || robot) { ln(13, 1.8, 13, 5.4, 0x4a4e6a, 0.7); ln(14.7, 1.8, 14.7, 5.4, 0x4a4e6a, 0.7); }   // glove knuckles (outfit gloves only)
  }
  // Weapon canvas is 64x20 logical units; the barrel axis sits at the origin point listed in WA.
  // gs = on-screen size of each weapon relative to its 64x20 art (keeps guns in proportion to the ~52 unit tall soldier)
  const WA = {
    pistol:  { o: [12, 9],   h: [12, 16], s: [14, 16], m: [33, 9],   kick: 2.5, fs: 13, gs: 0.62 },
    rifle:   { o: [20, 9],   h: [18, 16], s: [38, 10], m: [60, 9],   kick: 2,   fs: 17, gs: 0.48 },
    shotgun: { o: [20, 8],   h: [20, 16], s: [41, 12], m: [61, 8],   kick: 4,   fs: 21, gs: 0.46 },
    sniper:  { o: [22, 8.7], h: [19, 16], s: [36, 10], m: [63, 8.7], kick: 4.5, fs: 21, gs: 0.5 },
    rocket:  { o: [14, 8.5], h: [19, 16], s: [36, 10], m: [62, 8.5], kick: 6,   fs: 24, gs: 0.5 },
    laser:   { o: [18, 9],   h: [17, 16], s: [38, 10], m: [58, 8.9], kick: 1.8, fs: 16, gs: 0.5 },
    flame:   { o: [20, 9],   h: [22, 16], s: [38, 10], m: [60, 8.9], kick: 0.8, fs: 12, gs: 0.48 },
    viper:   { o: [14, 9],   h: [16, 16], s: [30, 10], m: [52, 8.5], kick: 1.4, fs: 13, gs: 0.56 }
  };
  function drawWeapon(g, t, k) {
    // Simple arcade guns: flat colour blocks, one darker lower band (flat pen), thin outline, one accent colour. Same 64x20 canvas and grip/muzzle positions as before.
    const { rr, rrs, ci, dot, ln } = pen(g, k, 0, GUN_LW, true), hi = 0xe4ecff, dk = 0x343a4d, md = 0x5d6a88, lt = 0x8794b3, wood = 0x7b5a3a, olive = 0x4f6b3d, acc = 0xff8a1f;
    const guard = (x, y, w, h) => { ln(x, y, x, y + h, dk, 1.1); ln(x, y + h, x + w, y + h, dk, 1.1); ln(x + w, y + h, x + w, y, dk, 1.1); };
    if (t === 'pistol') {
      rrs(7.5, 12.5, 8.5, 7.3, 2.2, olive);                                // grip
      rrs(6, 11.2, 16, 3.3, 1, dk); guard(16.5, 12.2, 4, 3.4);             // frame + trigger guard
      rrs(5.5, 4.6, 25.5, 7.4, 2.4, md); ln(7, 5.9, 29, 5.9, hi, 1);        // slide + highlight
      ln(14, 10.9, 29.5, 10.9, acc, 1.3);                                  // accent stripe
      rrs(30.5, 6.2, 3, 4, 1.2, dk);                                       // muzzle
    } else if (t === 'rifle') {
      rrs(0.8, 6.6, 14, 10, 3.5, olive); rr(0, 7.6, 2.6, 8, 1, dk);        // stock + pad
      rrs(16, 12.2, 4.3, 7.6, 1.6, dk); rrs(21.5, 12, 7.4, 8, 2, dk); guard(18.5, 12, 2.6, 3.2);   // grip + magazine
      rrs(13, 5.2, 23, 8.6, 2.6, md); ln(15, 6.4, 34, 6.4, hi, 1); ln(14.5, 12, 34.5, 12, acc, 1.1);   // receiver
      rrs(34.5, 5.8, 13.5, 7, 2.2, olive);                                 // handguard
      rr(47, 7.7, 9, 2.6, 1, lt); rrs(55.6, 6.4, 4.4, 5.3, 1.2, dk);       // barrel + muzzle
      rr(45.5, 3.8, 2.4, 3.6, 0.6, dk); rr(15, 3.6, 4, 2.2, 0.6, dk);      // sights
    } else if (t === 'shotgun') {
      rrs(0.8, 7.8, 14.5, 9.5, 3.5, wood); rr(0, 8.8, 2.6, 7.6, 1, dk);    // wood stock + pad
      rrs(18, 12.3, 4.3, 7.4, 1.6, wood); guard(18.5, 12.2, 3, 3.2);       // grip
      rrs(14, 5.3, 15.5, 8.2, 2.6, dk); ln(16, 6.4, 27, 6.4, hi, 1); ln(15.5, 12, 28, 12, acc, 1.1);   // receiver
      rrs(28, 6.2, 32, 3.4, 1.3, lt); ln(30, 7.1, 58.5, 7.1, hi, 0.9);     // barrel
      rrs(28, 10.2, 27, 2.8, 1.2, md); rr(54, 9.8, 3, 3.6, 1, dk);         // magazine tube + cap
      rrs(35.5, 8.6, 12.5, 6.4, 2.5, wood);                                // pump
      rr(58.5, 4.6, 2.4, 2.2, 0.6, 0xffe38a);                              // bead sight
    } else if (t === 'laser') {                                            // sleek white energy rifle: glowing cyan cell, ringed barrel, round emitter
      const cy = 0x27e8ff;
      rrs(0.8, 6.8, 13, 8.6, 3.4, lt); rr(0, 7.8, 2.4, 6.6, 1, dk);        // stock
      rrs(16, 12.2, 4.3, 7.6, 1.6, dk); guard(18.5, 12.2, 3, 3.2);         // grip
      rrs(12.5, 4.8, 26, 9, 3.4, hi); ln(15, 6.2, 36, 6.2, 0xffffff, 1);   // body + highlight
      rrs(18, 7.2, 14.5, 3.8, 1.6, 0x0e3a4a); ln(19.5, 9.1, 31, 9.1, cy, 1.8);   // energy cell
      rrs(38, 6, 12.5, 5.6, 2.4, md); rr(41.2, 5.2, 1.6, 7.2, 0.6, cy); rr(45.4, 5.2, 1.6, 7.2, 0.6, cy);   // barrel + glowing rings
      rrs(50, 5.2, 7.8, 7.4, 3, dk); dot(56, 8.9, 1.9, 0x9ff7ff);          // emitter
      rr(15, 3.2, 5, 2, 0.6, dk);                                          // sight
    } else if (t === 'flame') {                                            // flamethrower: red fuel tank, hose, steel pipe, orange nozzle with a pilot light
      rrs(0.8, 3.4, 16, 11.4, 5, 0xc2392b); ln(5.2, 3.8, 5.2, 14.4, 0x7a1f18, 1); ln(11.2, 3.8, 11.2, 14.4, 0x7a1f18, 1); rr(14.6, 6.4, 3, 5, 1, dk);   // tank
      rrs(17, 6.4, 18, 7.2, 2.4, md); ln(19, 7.6, 33, 7.6, hi, 1);         // body
      rrs(21, 12.2, 4.3, 7.4, 1.6, dk); guard(22.5, 12.2, 3, 3.2);         // grip
      ln(14, 11, 21, 12.6, dk, 1.4);                                       // hose
      rrs(34.5, 7.2, 18, 3.8, 1.6, lt); ln(36, 8.1, 51, 8.1, hi, 0.9);     // pipe
      rrs(51, 5.2, 8, 7.6, 2.4, acc); rr(57.4, 6.4, 2.2, 5, 1, 0xffd23b); dot(59.2, 8.9, 1.3, 0xffee55);   // nozzle + pilot flame
    } else if (t === 'viper') {                                            // compact SMG: short shrouded barrel, long curved magazine, green accent
      rrs(10, 5.4, 28, 8, 2.4, dk); ln(12, 6.7, 36, 6.7, lt, 1); ln(13, 12, 36, 12, 0x7dff9b, 1.1);   // body + stripe
      rrs(14.5, 12.2, 4.3, 7.4, 1.6, dk); guard(18.2, 12.2, 3.2, 3.2);     // grip
      rrs(24, 12.4, 5, 5.6, 1.2, md); rrs(26, 16.4, 4.6, 3.2, 1, md);       // curved magazine
      ln(10, 7, 3, 7, lt, 1.2); ln(3, 7, 3, 13, lt, 1.2);                  // folding wire stock
      rrs(37, 5.8, 12, 6, 1.8, md); [39.5, 42.5, 45.5].forEach((x) => ln(x, 6.6, x, 10.8, dk, 0.9)); rr(48.6, 7, 3.6, 3.6, 1, dk);   // shroud + vents + muzzle
      rr(30, 3.6, 5, 2, 0.6, dk);                                          // sight
    } else if (t === 'rocket') {                                           // RPG-style launcher: flared rear, wood-wrapped tube, black body with sights, two grips, pear-shaped warhead
      const blk = 0x2a2d33, bw = 0xa4592a, bwl = 0xc47a42, gr = 0x6b7a3c;
      rrs(0.4, 2.2, 3.4, 12.6, 1.4, blk); rrs(3, 4.6, 6, 8, 2, blk);        // flared rear bell + taper
      rrs(8.5, 5.2, 18, 6.8, 2.4, bw); ln(10, 6.4, 25, 6.4, bwl, 1);         // wood-wrapped middle tube + highlight
      ln(13, 5.2, 13, 12, dk, 0.9); ln(21, 5.2, 21, 12, dk, 0.9);            // metal retaining bands
      rrs(26, 5.6, 20, 5.6, 2, blk); rr(30, 3.4, 4, 2.4, 1, blk); rr(39, 3.4, 4, 2.4, 1, blk);   // black body + two sights
      rrs(18, 12, 4.2, 7, 1.4, wood); rrs(32, 11.4, 3.2, 7.4, 1.2, 0x7a4a2a); guard(34.5, 11.4, 3.4, 3.6);   // wooden front grip + pistol grip + trigger guard
      rrs(41, 6.8, 5, 3.6, 1.6, blk); rrs(45.5, 4.8, 12, 7.6, 3.6, gr); ln(47, 6.4, 55, 6.4, 0x9aaa5c, 1);       // warhead neck + pear-shaped olive warhead
      rr(57, 6.4, 3, 3.8, 1.3, 0x3a3f33);                                    // warhead tip
    } else {
      rrs(0.8, 6.8, 16.5, 10.5, 3.6, olive); rr(3, 5.6, 9, 2.4, 1, dk);    // stock + cheek rest
      rrs(18.2, 12.4, 4.3, 7.2, 1.6, dk); guard(20, 12.2, 3, 3.4); rrs(24.5, 12.4, 5.4, 4.6, 1.2, dk);   // grip + magazine
      ln(41, 10, 38.5, 17, dk, 1.2); ln(44, 10, 46.5, 17, dk, 1.2);        // bipod
      rrs(16, 5.4, 20.5, 8, 2.6, md); ln(18, 6.8, 34, 6.8, hi, 1);         // receiver
      rrs(36, 7.4, 25, 2.6, 1.1, lt); rrs(59.4, 6, 3.8, 5.4, 1.2, dk);     // long barrel + muzzle brake
      rrs(20.5, 1.2, 24.5, 4.4, 2.2, dk); rrs(43, 0.6, 5, 5.6, 2.2, dk); dot(45.5, 3.4, 1.6, 0x27e8ff);   // scope + lens
      rr(25, 4.6, 2.4, 2, 0.5, dk); rr(37.5, 4.6, 2.4, 2, 0.5, dk);        // scope mounts
    }
  }

  // ---- Jointed rig: head, torso, two legs, two arms and a weapon that follow the aim ----
  const ARM_L = 10, ARM_SLV = 4.8, ARM_HAND = 4.8;   // ARM_SLV = length of the sleeve part from the shoulder pivot, ARM_HAND = pivot-free distance from the hand frame's left edge to the hand centre (logical units)
  function makeRig(sc, id, wk, s, depth) {
    if (!WA[wk] || !sc.textures.exists('w_' + wk)) wk = 'pistol';              // never build a rig around a weapon whose sprite is missing
    const k4 = s / 4;
    const I = (key, ox, oy, d) => sc.add.image(0, 0, key).setOrigin(ox, oy).setScale(k4).setDepth(depth + d);
    const R = { s, id, wk, phase: 0, recoil: 0, flashT: 0, mx: 0, my: 0, hs: 'n' };
    R.shB = I('k' + id, 6.5 / 14, 2 / 15, 0).setTint(0xb8b8c8); R.thB = I('u' + id, 0.5, 2 / 13, 0.002).setTint(0xb8b8c8);
    R.shF = I('k' + id, 6.5 / 14, 2 / 15, 0.01); R.thF = I('u' + id, 0.5, 2 / 13, 0.012);
    R.torso = I('t' + id, 0.5, 0.5, 0.02);
    R.head = I('h' + id + 'n', 0.5, 0.5, 0.03).setScale(k4 * 0.82);
    R.gun = sc.add.image(0, 0, 'w_' + wk).setOrigin(WA[wk].o[0] / 64, WA[wk].o[1] / 20).setScale(k4 * WA[wk].gs).setDepth(depth + 0.04);
    // The arm texture is split into a stretchable sleeve ('sl') and an unstretched hand ('hd'), so the hand keeps its shape however far the arm reaches.
    const AT = sc.textures.get('a' + id), AW = AT.getSourceImage().width, AH = AT.getSourceImage().height;
    if (!AT.has('sl')) { AT.add('sl', 0, 0, 0, AW * 0.55, AH); AT.add('hd', 0, AW * 0.5, 0, AW * 0.5, AH); }
    const AI = (fr, ox, d) => sc.add.image(0, 0, 'a' + id, fr).setOrigin(ox, 0.5).setScale(k4).setDepth(depth + d);
    R.armB = AI('sl', 0.25 / 0.55, 0.05).setTint(0xd0d0e0); R.hndB = AI('hd', 0, 0.051).setTint(0xd0d0e0);
    R.armF = AI('sl', 0.25 / 0.55, 0.06); R.hndF = AI('hd', 0, 0.061);
    R.layer = () => R.armB.setDepth(depth + 0.05);   // same layering for every weapon, exactly as the pistol
    R.layer();
    R.flash = sc.add.image(0, 0, 'flash').setDepth(depth + 0.07).setVisible(false);
    R.cone = sc.add.image(0, 0, 'cone').setOrigin(0, 0.5).setDepth(depth + 0.065).setVisible(false);
    R.lean = 0; R.sq = 0; R.pvy = 0; R.wasG = true;
    R.all = [R.shB, R.thB, R.shF, R.thF, R.torso, R.head, R.gun, R.armB, R.hndB, R.armF, R.hndF, R.flash, R.cone];
    R.setWeapon = (w) => { if (!WA[w] || !sc.textures.exists('w_' + w)) { console.warn('[weapons] no sprite for "' + w + '", showing the pistol instead'); w = 'pistol'; } R.wk = w; R.gun.setTexture('w_' + w).setOrigin(WA[w].o[0] / 64, WA[w].o[1] / 20).setScale(k4 * WA[w].gs); R.layer(); };
    R.kick = () => { R.recoil = WA[R.wk].kick; R.flashT = 70; };
    R.tint = (on) => {
      R.all.forEach((p) => { if (p !== R.flash && p !== R.cone) { if (on) p.setTintFill(0xffffff); else p.clearTint(); } });
      if (!on) { R.shB.setTint(0xb8b8c8); R.thB.setTint(0xb8b8c8); R.armB.setTint(0xd0d0e0); R.hndB.setTint(0xd0d0e0); }
    };
    R.setAlpha = (a) => R.all.forEach((p) => { if (p !== R.flash && p !== R.cone) p.setAlpha(a); });
    R.destroy = () => R.all.forEach((p) => p.destroy());
    R.update = (x, y, st) => {
      // the drawn aim eases toward the target (shortest way round) so the weapon turns smoothly
      if (R.cur === undefined) R.cur = st.aim;
      else R.cur += Math.atan2(Math.sin(st.aim - R.cur), Math.cos(st.aim - R.cur)) * (1 - Math.exp(-st.dt * 0.04));
      const dir = Math.cos(R.cur) >= 0 ? 1 : -1, t = st.t / 1000, W_ = WA[R.wk], sp = Math.abs(st.vx);
      let bob = 0, breathe = Math.sin(t * 2.4) * 0.6, a1 = 0, a2 = 0, b1 = 0, b2 = 0, sway = 0;
      if (!st.ground) { if (st.vy < 0) { a1 = 0.7; b1 = 1.0; a2 = -0.45; b2 = 0.4; } else { a1 = 0.35; b1 = 0.5; a2 = -0.3; b2 = 0.5; } }
      else if (sp > 25 && !st.dead) {
        R.phase += sp * st.dt * 0.0011; const amp = 0.25 + 0.5 * Math.min(1, sp / 220);
        a1 = amp * Math.sin(R.phase); b1 = 1.15 * Math.max(0, Math.cos(R.phase)); a2 = amp * Math.sin(R.phase + Math.PI); b2 = 1.15 * Math.max(0, Math.cos(R.phase + Math.PI));
        bob = Math.abs(Math.cos(R.phase)) * 1.6; breathe = 0;
      } else { sway = Math.sin(t * 1.3) * 0.35; a1 = 0.03; a2 = -0.03; }                       // idle: gentle weight shift
      if (st.ground && !R.wasG && R.pvy > 120) R.sq = Math.min(1, R.pvy / 650);                 // landing squash
      R.wasG = st.ground; R.pvy = st.vy; R.sq = Math.max(0, R.sq - st.dt * 0.006);
      const sq = R.sq; a1 += 0.45 * sq; a2 += 0.45 * sq; b1 += 0.9 * sq; b2 += 0.9 * sq;
      R.lean += (Math.max(-1, Math.min(1, st.vx / 260)) * (st.ground ? 0.1 : 0.06) - R.lean) * (1 - Math.exp(-st.dt * 0.02));   // lean into the run
      let aim = R.cur, tilt = 0;
      if (st.pose === 'win') { aim = -Math.PI / 2 + Math.sin(t * 9) * 0.25; bob += Math.abs(Math.sin(t * 7)) * 3; }
      if (st.reload > 0) tilt = 0.8 * dir + Math.sin(t * 18) * 0.06;
      const A = aim + tilt, ca = Math.cos(A), sa = Math.sin(A);
      const rot = st.rot || 0, cr = Math.cos(rot), sr = Math.sin(rot), fy = y + 25 * s;
      const P = (p, ox, oy, r) => { const py = oy - 25; p.setPosition(x + s * (ox * cr - py * sr), fy + s * (ox * sr + py * cr)); p.setRotation(r + rot); };
      [R.thB, R.shB, R.thF, R.shF, R.torso, R.head].forEach((p) => p.setFlipX(dir < 0));
      const hipY = 6.5 - bob * 0.2 + sq * 2, leg = (th, sh, side, a, bend) => {                  // two-segment leg: thigh, then shin bent at the knee
        const hx = side * 2.5 * dir, t1 = -a * dir; P(th, hx, hipY, t1);
        P(sh, hx - 8 * Math.sin(t1), hipY + 8 * Math.cos(t1), t1 + bend * dir);
      };
      leg(R.thB, R.shB, -1, a2, b2); leg(R.thF, R.shF, 1, a1, b1);
      const torsoY = -1 - bob * 0.6 + breathe * 0.5 + sq * 2;
      P(R.torso, sway * dir, torsoY, R.lean);
      const headDy = Math.max(-2, Math.min(2, -st.vy * 0.003));                                   // head lags behind a jump / fall
      P(R.head, 1.5 * dir + R.lean * 7 + sway, -17.5 - bob + breathe + sq * 2 + headDy, st.dead ? 0 : Math.sin(R.phase * 2) * 0.04 * (sp > 25 ? 1 : 0) + R.lean * 0.5);
      if (R.hs !== st.head) { R.hs = st.head; R.head.setTexture('h' + R.id + st.head); }
      const shx = 2 * dir + R.lean * 4, shy = -3 - bob * 0.6 + breathe * 0.5 + sq * 2, gd = 10 - R.recoil, gx = shx + ca * gd, gy = shy + sa * gd;
      P(R.gun, gx, gy, A); R.gun.setFlipY(dir < 0).setVisible(!st.hideGun);
      const L2W = (p) => { const ux = (p[0] - W_.o[0]) * W_.gs, uy = (p[1] - W_.o[1]) * W_.gs * (dir < 0 ? -1 : 1); return [gx + ux * ca - uy * sa, gy + ux * sa + uy * ca]; };
      const arm = (p, hp, tx, ty, mx, ex) => { const dx = tx - shx, dy = ty - shy, d = Math.hypot(dx, dy), an = Math.atan2(dy, dx);
        // ex (support hand of a two-handed gun): stretch the sleeve so the HAND lands exactly on the gun's support point (the old rule stopped short and left a second hand next to the grip hand)
        const f = ex ? Math.min(mx, Math.max(0.6, (d - ARM_HAND) / ARM_SLV)) : Math.min(mx || 1.5, Math.max(0.6, d / ARM_L)), ho = ex ? ARM_SLV * f : 5 * f;
        P(p, shx, shy, an); p.setScale(k4 * f, k4).setFlipY(dir < 0);
        P(hp, shx + Math.cos(an) * ho, shy + Math.sin(an) * ho, an); hp.setFlipY(dir < 0); };   // hand sits at the end of the stretched sleeve, not stretched itself
      if (st.hideGun) { arm(R.armF, R.hndF, shx + dir, shy + 10); arm(R.armB, R.hndB, shx - dir, shy + 10); }
      else { const H = L2W(W_.h), S2 = L2W(R.wk === 'pistol' ? W_.s : [W_.h[0] + 2, W_.h[1]]); arm(R.armF, R.hndF, H[0], H[1]); arm(R.armB, R.hndB, S2[0], S2[1], 2.2); }   // back arm = same 2-unit offset from the grip the pistol uses
      const M = L2W(W_.m); R.mx = x + s * M[0]; R.my = y + s * M[1];
      if (R.flashT > 0 && !st.hideGun) { P(R.flash, M[0] + ca * 3, M[1] + sa * 3, A); R.flash.setVisible(true).setAlpha(Math.min(1, R.flashT / 45)).setScale(s * W_.fs / 64); R.flashT -= st.dt; }
      else R.flash.setVisible(false);
      if (R.flashT > 0 && !st.hideGun) { P(R.cone, M[0] + ca * 0.5, M[1] + sa * 0.5, A); R.cone.setVisible(true).setAlpha(Math.min(1, R.flashT / 55)).setScale(s * W_.fs * 1.7 / 64, s * W_.fs * 0.8 / 32).setFlipY(dir < 0); }
      else R.cone.setVisible(false);
      R.recoil = Math.max(0, R.recoil - st.dt * 0.03);
    };
    return R;
  }

  // =====================  Online matchmaking screen  =====================
  // MULTIPLAYER 1V1 has NO map screen. The match service pairs two players and picks ONE random map for the match (server side, once), then tells both.
  // A service is any object { findMatch(cb, info) { ...; return { cancel() { ... } }; } } assigned to BULLETRIFT.matchmaking.service, or the built-in WebSocket
  // service used when a server address is configured (MATCH_SERVER_URL below, or window.BULLETRIFT_MATCH_URL). server/server.js is a ready-made matching server.
  //   cb   = { onStatus(state, text), onMatch(match) }, state: connecting | searching | found | failed
  //   info = { name, gender, skin, look }   (your outfit, so the opponent can see it)
  //   match = { map: 'neon'|'nature'|'desert'|'bunker'|'frozen'|'school'|'hospital'|'factory', host: bool, opponent: { name, gender, skin, look }, submitWeapon(key, how)? }
  // If match.map is missing or unknown the match is refused: each player must never pick a map on their own. Nothing here invents players or connections.
  const MATCH_SERVER_URL = '';          // e.g. 'wss://your-host.example/play'  (empty = not connected)
  function wsService(baseUrl) {
    // DEAD LOCK online (Cloudflare Workers + Durable Objects). Two WebSockets are used, exactly as the server expects:
    //   1. the LOBBY socket   <base>/ws             : one opening message { t:'find'|'create'|'join', name, gender, skin, look, code? } -> 'room' / 'match' / 'error'
    //   2. the MATCH socket   <base><match.path>?token=<secret token from the lobby>  : the live 1v1 (server-authoritative: health, hits, rounds, scores)
    // The secret token is kept only in memory (never in the page, never in localStorage). If the match socket drops, it is re-opened with the same token for
    // up to RECONNECT_MS (the server holds the match for 10 s); the server then sends 'ready' + 'resume' and the game continues where it stopped.
    const root = String(baseUrl).replace(/\/+$/, '').replace(/\/ws$/, '');
    const RECONNECT_MS = 11000, NO_RETRY = { 1000: 1, 1008: 1, 4001: 1, 4002: 1, 4003: 1, 4005: 1, 4009: 1, 4010: 1 };
    const ERRORS = { invalid: 'ENTER A 4-DIGIT ROOM CODE', noroom: 'ROOM NOT FOUND. CHECK THE CODE AND TRY AGAIN', full: 'THIS ROOM IS ALREADY FULL', own: 'THAT IS YOUR OWN ROOM', rate: 'TOO MANY WRONG CODES. TRY AGAIN LATER', expired: 'THE ROOM EXPIRED BECAUSE NOBODY JOINED', busy: 'NO FREE ROOMS RIGHT NOW. TRY AGAIN', timeout: 'CONNECTION TIMED OUT. TRY AGAIN', bad_profile: 'YOUR PLAYER NAME OR OUTFIT WAS REFUSED BY THE SERVER', bad_message: 'THE SERVER REFUSED THE REQUEST' };
    const connect = (cb, info, first, waitText) => {
      let lobby = null, ws = null, matched = false, closed = false, done = false, down = false, retryT = 0, pingT = 0, token = null, path = '', net = null, pend = [], t0 = 0;
      const fail = (t) => { if (!matched && !closed) { closed = true; cb.onStatus('failed', t); } };
      const push = (m) => { if (net) net(m); else if (pend.length < 300) pend.push(m); };      // kept until the arena listens (it is created a moment after the match is found)
      const sendRaw = (o) => { try { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(o)); return true; } } catch (e) { /* ignore */ } return false; };
      const stop = () => { closed = true; clearTimeout(retryT); clearInterval(pingT); };
      const giveUp = () => { if (closed) return; stop(); push({ t: 'left', lost: true }); if (!net && cb.onLeft) cb.onLeft(); };
      const scheduleRetry = () => {
        if (closed) return;
        if (Date.now() - t0 > RECONNECT_MS) { giveUp(); return; }
        clearTimeout(retryT); retryT = setTimeout(() => { if (!closed) openMatch(false); }, 700);
      };
      // ----- the live match socket
      const openMatch = (first1) => {
        let w = null; try { w = new WebSocket(root + path + '?token=' + encodeURIComponent(token)); } catch (e) { if (first1) { fail('COULD NOT CONNECT TO MATCH SERVER'); return; } scheduleRetry(); return; }
        const mine = w;
        w.onopen = () => { if (closed) { try { mine.close(); } catch (e) { /* ignore */ } return; } ws = mine; sendRaw({ t: 'ping' }); };     // (send something at once: required by the local Wrangler)
        w.onmessage = (ev) => {
          let m = null; try { m = JSON.parse(ev.data); } catch (e) { return; }
          if (!m || typeof m !== 'object' || closed || ws !== mine) return;
          if (m.t === 'pong') return;
          if (m.t === 'ready') {
            if (first1 && !matched) {
              matched = true; down = false;
              cb.onMatch({ map: m.map, host: m.slot === 0, slot: m.slot, room: m.room || null, opponent: m.opponent,
                listen: (fn) => { net = fn; while (fn && pend.length) fn(pend.shift()); }, send: (o) => sendRaw(o), requeue: (arr) => { pend = arr.concat(pend); },
                close: (polite) => { const was = closed; stop(); if (polite && !was) sendRaw({ t: 'leave' }); net = null; try { mine.close(); } catch (e) { /* ignore */ } try { ws && ws.close(); } catch (e) { /* ignore */ } } });
              clearInterval(pingT); pingT = setInterval(() => sendRaw({ t: 'ping' }), 8000);
            } else if (down) { down = false; clearTimeout(retryT); push({ t: 'conn', up: true }); }
            return;
          }
          if (m.t === 'error' && !matched) { stop(); cb.onStatus('failed', ({ nomatch: 'THE MATCH NO LONGER EXISTS', badtoken: 'MATCH ACCESS DENIED' })[m.code] || ERRORS[m.code] || 'MATCH ERROR'); return; }
          if (m.t === 'rematch_end' || (m.t === 'match_end' && m.reason && m.reason !== 'complete' && m.reason !== 'draw')) done = true;   // the server closes the socket after these: not a connection loss
          m._at = performance.now(); push(m);
        };
        w.onerror = () => {};
        w.onclose = (ev) => {
          if (ws !== mine && matched) return;                                       // an old socket that was replaced
          if (closed) return;
          if (!matched) { fail('CONNECTION TO MATCH SERVER LOST'); return; }
          if (done || NO_RETRY[ev.code]) { stop(); push({ t: 'closed', code: ev.code }); if (!net && cb.onLeft) cb.onLeft(); return; }
          if (!down) { down = true; push({ t: 'conn', up: false }); t0 = Date.now(); }
          scheduleRetry();
        };
      };
      // ----- the lobby socket
      try { lobby = new WebSocket(root + '/ws'); } catch (e) { setTimeout(() => fail('COULD NOT CONNECT TO MATCH SERVER'), 0); return { cancel() {} }; }
      lobby.onopen = () => { cb.onStatus('searching', waitText); try { lobby.send(JSON.stringify(Object.assign({ name: info.name, gender: info.gender, skin: info.skin, look: info.look, lvl: info.lvl }, first))); } catch (e) { fail('COULD NOT CONNECT TO MATCH SERVER'); } };
      lobby.onmessage = (ev) => {
        let m = null; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (!m || typeof m !== 'object' || closed || matched) return;
        if (m.t === 'match' && !token) {
          if (typeof m.token !== 'string' || typeof m.path !== 'string' || !/^\/match\/[a-f0-9]{32}$/.test(m.path)) { fail('MATCH REFUSED: BAD SERVER REPLY'); return; }
          token = m.token; path = m.path; t0 = Date.now(); cb.onStatus('searching', 'CONNECTING TO MATCH...'); openMatch(true);
        } else if (m.t === 'room' && /^\d{4}$/.test(String(m.code)) && cb.onRoom) cb.onRoom(String(m.code));
        else if (m.t === 'error') { closed = true; cb.onStatus('failed', ERRORS[m.code] || 'ROOM ERROR'); try { lobby.close(); } catch (e) { /* ignore */ } }
      };
      lobby.onerror = () => fail('COULD NOT CONNECT TO MATCH SERVER');
      lobby.onclose = () => { if (!matched && !token && !closed) fail('CONNECTION TO MATCH SERVER LOST'); };
      return { cancel() { if (!matched) { try { lobby.send(JSON.stringify({ t: 'leave' })); } catch (e) { /* ignore */ } } else sendRaw({ t: 'leave' }); stop(); try { lobby.close(); } catch (e) { /* ignore */ } try { ws && ws.close(); } catch (e) { /* ignore */ } } };
    };
    return {
      findMatch(cb, info) { return connect(cb, info, { t: 'find' }, 'SEARCHING FOR PLAYER...'); },
      createRoom(cb, info) { return connect(cb, info, { t: 'create' }, 'CREATING ROOM...'); },
      joinRoom(cb, info, code) { return connect(cb, info, { t: 'join', code }, 'JOINING ROOM ' + code + '...'); }
    };
  }
  const myInfo = () => ({ name: S.name, gender: S.gender, skin: S.skin, look: netLook(S.look), lvl: xpLevel(S.xp) });
  // opponent data comes from the network: every field is validated before it is used
  function cleanOpponent(o) {
    if (!o || typeof o !== 'object') return null;
    const g = o.gender === 'female' ? 'F' : 'M', si = Math.max(0, SKINS.findIndex((k) => k.id === o.skin));
    return { name: typeof o.name === 'string' && o.name.trim() ? o.name.replace(/[^\w \-.]/g, '').slice(0, 12) || 'PLAYER' : 'PLAYER', gender: g === 'F' ? 'female' : 'male', lookId: lookIdFor(g, si, o.look), look: cleanLook(o.look),
      lvl: Number.isInteger(o.lvl) && o.lvl >= 1 && o.lvl <= 9999 ? o.lvl : 0 };   // lvl: the opponent's real level when the server passes it on (0 = unknown, then no level is shown)
  }
  const Matchmaking = {
    service: null, handle: null, state: 'idle', priv: false,
    setStatus(state, text) {
      this.state = state; const st = $('mmStatus'); st.dataset.state = state; st.textContent = text;
      const radar = $('radar'); radar.classList.toggle('off', state === 'cancelled' || state === 'found' || state === 'failed'); radar.classList.toggle('dim', state === 'unavailable');
      $('mmTitle').textContent = state === 'cancelled' ? 'SEARCH STOPPED' : state === 'found' ? 'OPPONENT FOUND' : state === 'failed' ? 'CONNECTION FAILED' : 'SEARCHING FOR PLAYER...';
      $('mmCancel').textContent = state === 'cancelled' || state === 'failed' ? (this.priv ? 'BACK TO MENU' : 'SEARCH AGAIN') : 'CANCEL';
      $('mmNote').hidden = state !== 'unavailable';
    },
    // The map box: before a match it only says the map is random; once a match is found it shows the ONE map both players got.
    paintMap(map) {
      let box = document.getElementById('mmMap');   // not $(): $ returns a dummy div for unknown ids
      if (!box) {
        const st = document.createElement('style');
        st.textContent = '#mmMap,#mmOpp{display:flex;align-items:center;gap:10px;margin:8px auto 4px;padding:6px 10px;max-width:420px;background:#181a45;border:2px solid #3b4aa0;border-radius:10px;text-align:left}' +
          '#mmMapImg{flex:none;width:96px;aspect-ratio:16/9;border-radius:6px;border:2px solid #101028;background:#26306e center/cover no-repeat}#mmMap small,#mmOpp small{display:block;font:11px Arial,sans-serif;letter-spacing:.12em;color:#ffb347}' +
          '#mmMapName,#mmOppName{display:block;font-weight:bold;font-size:15px;letter-spacing:.05em;color:#fff}#mmMapNote{display:block;font:11px Arial,sans-serif;color:#bcd7ff}' +
          '#mmOppCanvas{flex:none;width:120px;height:91px;border-radius:6px;background:radial-gradient(#26306e,#10122e)}' +
          '@media (max-height:480px){#mmMap,#mmOpp{margin:2px auto;padding:3px 8px}#mmMapImg{width:64px}#mmMapNote{display:none}#mmOppCanvas{width:72px;height:55px}}';
        document.head.appendChild(st);
        box = document.createElement('div'); box.id = 'mmMap';
        box.innerHTML = '<div id="mmMapImg"></div><div><small id="mmMapTag">MAP</small><span id="mmMapName"></span><span id="mmMapNote"></span></div>';
        $('mm').querySelector('.row').before(box);
      }
      const m = map && MAPS[map] ? MAPS[map] : null;
      $('mmMapName').textContent = m ? m.name : 'RANDOM MAP'; $('mmMapImg').style.backgroundImage = m && m.preview ? 'url(' + m.preview + ')' : 'none';
      $('mmMapTag').textContent = m ? 'MATCH MAP (SAME FOR BOTH PLAYERS)' : 'MAP';
      $('mmMapNote').textContent = m ? 'Picked once by the match server.' : 'Picked at random when an opponent is found - you do not choose it.';
    },
    paintOpponent(o) {                                 // shows the opponent's name and the outfit they equipped
      let box = document.getElementById('mmOpp');
      if (!box) {
        box = document.createElement('div'); box.id = 'mmOpp'; box.hidden = true;
        box.innerHTML = '<canvas id="mmOppCanvas" width="250" height="190"></canvas><div><small>OPPONENT</small><span id="mmOppName"></span></div>';
        document.getElementById('mmMap').after(box);
      }
      box.hidden = !o; if (!o) return;
      document.getElementById('mmOppName').textContent = o.name;
      try { paintLook(document.getElementById('mmOppCanvas'), ensureLook(o.lookId), 'pistol'); } catch (e) { /* picture is optional */ }
    },
    start() {
      clearTimeout(this.wt); if (this.handle && this.handle.cancel) this.handle.cancel(); this.priv = false;   // a public search never reuses a private room
      this.handle = null; BR.mpMap = null; BR.mpOpponent = null; this.paintMap(null); this.paintOpponent(null);
      const svc = this.svc();
      if (!svc) { this.setStatus('unavailable', 'ONLINE MATCHMAKING NOT CONNECTED YET'); return; }
      this.setStatus('connecting', 'CONNECTING TO MATCHMAKING SERVICE...');
      this.handle = svc.findMatch({ onStatus: (state, text) => this.setStatus(state, text), onMatch: (m) => this.matchFound(m), onLeft: () => this.opponentLeft() }, myInfo());
    },
    svc() {
      let url = (typeof window !== 'undefined' && window.BULLETRIFT_MATCH_URL) || MATCH_SERVER_URL;
      if (!url && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) url = 'ws://localhost:8787';      // local testing: `npx wrangler dev` in the worker folder
      return this.service || (url ? wsService(url) : null);
    },
    opponentLeft() {                                    // the other player disconnected / left: never leave this player stuck on the weapon screen
      if (this.state !== 'found' || $('mm').hidden) return;
      clearTimeout(this.wt); WeaponSelect.close(); this.handle = null; BR.mpMap = null; BR.mpOpponent = null; this.paintOpponent(null);
      this.setStatus('failed', 'YOUR OPPONENT LEFT THE MATCH'); toast('Your opponent left the match.');
    },
    cancel() { clearTimeout(this.wt); if (this.handle && this.handle.cancel) this.handle.cancel(); this.handle = null; this.setStatus('cancelled', 'SEARCH CANCELLED'); },
    close() { if (this.state !== 'cancelled') this.cancel(); clearTimeout(this.wt); $('mm').hidden = true; BR.mpMap = null; BR.mpOpponent = null; },
    matchFound(m) {
      // Both players must load ONE map, chosen once by the service. If it is missing or unknown the match is refused instead of letting each side pick its own.
      // It is kept in BR.mpMap for this match only, so it never overwrites your saved Play vs Robot map.
      if (!m || !MAPS[m.map]) { this.setStatus('failed', 'MATCH REFUSED: NO AGREED MAP FROM THE SERVICE'); return; }
      this.setStatus('found', 'YOU: CONNECTED   |   OPPONENT: CONNECTED'); BR.mpMap = m.map; BR.mpOpponent = cleanOpponent(m.opponent);
      this.paintMap(m.map); this.paintOpponent(BR.mpOpponent);
      clearTimeout(this.wt);                              // a short pause so both players can see the map and opponent, then the live match (weapon screen first) starts
      this.wt = setTimeout(() => {
        if (this.state !== 'found' || $('mm').hidden) return;
        if (typeof m.send !== 'function' || typeof m.listen !== 'function') { this.setStatus('failed', 'THIS MATCH SERVICE CANNOT CARRY A LIVE MATCH'); return; }
        BR.mpLive = { send: m.send, listen: m.listen, requeue: m.requeue || (() => {}), close: m.close || (() => {}), host: !!m.host, slot: m.slot === 1 ? 1 : 0 };
        this.handle = null; this.state = 'idle'; $('mm').hidden = true; SER.active = false; BR.go('Arena');
      }, 1500);
    }
  };
  // =====================  PRIVATE ROOMS (Multiplayer 1V1)  =====================
  // CREATE: the server makes a unique random 4-digit code; JOIN: the second player types it. Both are then paired by the SAME server logic as a public
  // match (one random map chosen once), through their own private connection: a private room can never enter the public queue.
  const Private = {
    mode: null, handle: null, code: null, busy: false,
    st(state, text) { const e = $('prStatus'); e.dataset.state = text ? state : 'idle'; e.textContent = text || ''; },
    stop() { if (this.handle && this.handle.cancel) { try { this.handle.cancel(); } catch (e) { /* ignore */ } } this.handle = null; this.busy = false; this.code = null; },
    open(mode) {
      this.stop(); this.mode = mode; BR.mpMap = null; BR.mpOpponent = null;
      $('mp').hidden = true; $('pr').hidden = false;
      $('prTitle').textContent = mode === 'create' ? 'CREATE PRIVATE ROOM' : 'JOIN PRIVATE ROOM';
      $('prCreate').hidden = mode !== 'create'; $('prJoin').hidden = mode !== 'join';
      $('prCode').textContent = '----'; $('prCopy').disabled = true; $('prInput').value = ''; $('prGo').disabled = false; this.st('idle', '');
      if (mode === 'create') this.go(); else setTimeout(() => { try { $('prInput').focus(); } catch (e) { /* ignore */ } }, 50);
    },
    go() {
      if (this.busy) return;                                 // no duplicate rooms / duplicate join attempts from repeated clicks
      const svc = Matchmaking.svc();
      if (!svc) { this.st('failed', 'ONLINE MATCHMAKING NOT CONNECTED YET'); return; }
      if (typeof svc.createRoom !== 'function' || typeof svc.joinRoom !== 'function') { this.st('failed', 'PRIVATE ROOMS ARE NOT SUPPORTED BY THIS SERVER'); return; }
      let code = null;
      if (this.mode === 'join') {
        code = $('prInput').value.replace(/\D/g, '');
        if (code.length !== 4) { this.st('failed', 'ENTER A 4-DIGIT ROOM CODE'); return; }
      }
      this.busy = true; if (this.mode === 'join') $('prGo').disabled = true;
      this.st('waiting', this.mode === 'create' ? 'CREATING ROOM...' : 'JOINING ROOM ' + code + '...');
      const cb = {
        onStatus: (state, text) => { if (state === 'failed') { this.handle = null; this.busy = false; $('prGo').disabled = false; $('prCopy').disabled = true; if (this.mode === 'create') $('prCode').textContent = '----'; this.st('failed', text); } else this.st('waiting', text); },
        onRoom: (cd) => { this.code = cd; $('prCode').textContent = cd; $('prCopy').disabled = false; this.st('waiting', 'YOU: CONNECTED   |   PLAYER 2: WAITING...'); },
        onMatch: (m) => { const h = this.handle; this.handle = null; this.busy = false; $('pr').hidden = true; $('mm').hidden = false; Matchmaking.handle = h; Matchmaking.priv = true; Matchmaking.matchFound(m); },
        onLeft: () => Matchmaking.opponentLeft()
      };
      this.handle = this.mode === 'create' ? svc.createRoom(cb, myInfo()) : svc.joinRoom(cb, myInfo(), code);
    },
    leave() { this.stop(); $('pr').hidden = true; $('mp').hidden = false; },
    copy() {
      if (!this.code) return;
      const ok = () => toast('Room code ' + this.code + ' copied');
      const fallback = () => { try { const t = document.createElement('textarea'); t.value = this.code; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select(); const r = document.execCommand('copy'); t.remove(); if (r) ok(); else toast('Could not copy. The code is ' + this.code); } catch (e) { toast('Could not copy. The code is ' + this.code); } };
      try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(this.code).then(ok, fallback); else fallback(); } catch (e) { fallback(); }
    }
  };
  $('prBack').onclick = () => Private.leave();
  $('prCopy').onclick = () => Private.copy();
  $('prGo').onclick = () => Private.go();
  $('prInput').addEventListener('input', () => { const i = $('prInput'), v = i.value.replace(/\D/g, '').slice(0, 4); if (i.value !== v) i.value = v; if ($('prStatus').dataset.state === 'failed') Private.st('idle', ''); });
  $('prInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') Private.go(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!$('pr').hidden) Private.leave(); else if (!$('mp').hidden) $('mp').hidden = true; else if (!$('controls').hidden) { $('controls').hidden = true; $('settings').hidden = false; } } });

  // =====================  Pre-match weapon selection (shared by Play vs Robot and, later, online 1v1)  =====================
  // WeaponSelect.open({ title, subtitle, seconds, onDone(weaponKey, 'confirm'|'timeout'), onBack() }) shows the screen; nothing here is
  // specific to the robot. Starts with nothing chosen: CONFIRM picks early, and when the 15 s run out the highlighted weapon is used,
  // or the Pistol if nothing was highlighted. onDone fires exactly once per open().
  const WeaponSelect = {
    built: false, done: true, sel: null, deadline: 0, total: 15000, timer: null, opts: null,
    build() {
      if (this.built) return; this.built = true;
      const st = document.createElement('style');
      st.textContent = '#wsel .card{text-align:center}#wsel .wsub{margin:-2px 0 6px;font-size:12px;color:#ffb347;letter-spacing:.12em}' +
        '#wsTime{font-size:30px;line-height:1;color:#ffe38a}#wsTime.low{color:#ff6b81}' +
        '#wsBar{height:8px;margin:6px 0 10px;background:#181a45;border:2px solid #27e8ff;border-radius:6px;overflow:hidden}' +
        '#wsBar i{display:block;height:100%;width:100%;background:linear-gradient(#27e8ff,#1a6bff);transform-origin:left center}#wsBar.low i{background:#ff6b81}' +
        '#wsGrid{display:grid;grid-template-columns:repeat(5,1fr);gap:10px}' +
        '#wsGrid .wcard img{width:100%;max-width:150px;height:44px}#wsGrid .wcard.sel{box-shadow:0 0 16px rgba(255,138,31,.7)}#wsGrid .wcard i{font-weight:bold}' +
        '#wsHint{min-height:16px;margin:8px 0 0;font:12px Arial,sans-serif;color:#bcd7ff}#wsOk:disabled{opacity:.5;cursor:not-allowed;filter:none}' +
        '@media (max-width:520px),(orientation:portrait){#wsGrid{grid-template-columns:repeat(2,1fr)}}@media (min-width:521px) and (orientation:landscape){#wsGrid.four{grid-template-columns:repeat(4,1fr)}}' +
        '@media (max-height:480px){#wsel{padding:4px}#wsel .card{padding:8px}#wsel h2{margin:0 0 2px;font-size:15px}#wsel .wsub{margin:0 0 2px;font-size:10px}#wsTime{font-size:20px}' +
        '#wsBar{height:6px;margin:3px 0 6px}#wsGrid{gap:6px}#wsGrid .wcard{padding:4px}#wsGrid .wcard img{height:30px;max-width:110px}#wsGrid .wcard b{font-size:12px}' +
        '#wsGrid .wcard span{font-size:10px;min-height:0}#wsHint{display:none}#wsel .row{margin-top:6px}#wsel .btn{min-height:38px;padding:6px 16px}}';
      document.head.appendChild(st);
      const el = document.createElement('div'); el.id = 'wsel'; el.className = 'panel'; el.hidden = true;
      el.innerHTML = '<div class="card wide"><h2 id="wsTitle">CHOOSE YOUR WEAPON</h2><div class="wsub" id="wsSub"></div>' +
        '<div id="wsTime">15</div><div id="wsBar"><i></i></div><div id="wsGrid" role="radiogroup" aria-label="Weapon"></div>' +
        '<p id="wsHint"></p><div class="row"><button id="wsOk" class="btn sm" disabled>CONFIRM</button></div></div>';
      $('ui').appendChild(el);
      UKEYS.forEach((k) => {
        const c = document.createElement('button');
        c.className = 'wcard'; c.dataset.w = k; c.setAttribute('role', 'radio'); c.setAttribute('aria-checked', 'false');
        c.innerHTML = '<img alt=""><b></b><span></span><i></i>';
        c.querySelector('b').textContent = WEAPONS[k].name; c.querySelector('span').textContent = WEAPONS[k].desc;
        c.onclick = () => this.pick(k);
        $('wsGrid').appendChild(c);
      });
      $('wsOk').onclick = () => { if (this.sel) this.finish(this.sel, 'confirm'); };
    },
    art(k) {                                           // the existing weapon artwork (already rendered for the armory cards)
      const a = document.querySelector('#wgrid .wcard[data-w="' + k + '"] img');
      if (a && a.src) return a.src;
      try { return game.textures.get('w_' + k).getSourceImage().toDataURL(); } catch (e) { return ''; }
    },
    open(opts) {
      this.build(); this.stop(); this.opts = opts || {}; this.done = false; this.sel = null;
      this.total = (this.opts.seconds || 15) * 1000; this.deadline = performance.now() + this.total; this.lastTick = null;
      $('wsTitle').textContent = this.opts.title || 'CHOOSE YOUR WEAPON'; $('wsSub').textContent = this.opts.subtitle || ''; $('wsSub').hidden = !this.opts.subtitle;
      const ex = Array.isArray(this.opts.exclude) ? this.opts.exclude : [];          // online: the Rocket Launcher is not offered
      $('wsGrid').classList.toggle('four', ex.length > 0);
      document.querySelectorAll('#wsGrid .wcard').forEach((c) => { c.querySelector('img').src = this.art(c.dataset.w); c.style.display = ex.includes(c.dataset.w) ? 'none' : ''; });
      this.paint(); $('wsel').hidden = false; this.tick();
      this.timer = setInterval(() => this.tick(), 100);
    },
    pick(k) {
      if (this.done || !WEAPONS[k]) return;
      if (isLocked(k)) { toast(lockText()); return; }
      this.sel = k; AUD.sfx('click', () => beep(700, 0.05, 'square'), 'ui'); this.paint();
    },
    paint() {
      document.querySelectorAll('#wsGrid .wcard').forEach((c) => {
        const on = c.dataset.w === this.sel, lk = isLocked(c.dataset.w);
        c.classList.toggle('sel', on); c.classList.toggle('locked', lk); c.setAttribute('aria-checked', on ? 'true' : 'false'); c.querySelector('i').textContent = lk ? 'LOCKED ' + rocketDone() + '/' + MAP_IDS.length : on ? 'SELECTED' : '';
        if (c.dataset.w === 'rocket') c.querySelector('span').textContent = lk ? 'Beat IMPOSSIBLE on every map' : WEAPONS.rocket.desc;
      });
      $('wsOk').disabled = !this.sel;
      $('wsHint').textContent = this.sel ? 'Selected: ' + WEAPONS[this.sel].name + '. Press CONFIRM to start now, or change your mind until time runs out.'
        : 'Pick a weapon. If time runs out with none chosen, you get the Pistol.';
    },
    tick() {
      if (this.done) return;
      const left = Math.max(0, this.deadline - performance.now()), sec = Math.ceil(left / 1000), low = sec <= 5;
      if (left > 0 && left <= 10000) AUD.cd(true);   // countdown.ogg starts when 10 seconds are left (once)   // countdown sound for the last 3 seconds, once each; stops with finish()/back()
      $('wsTime').textContent = sec; $('wsTime').classList.toggle('low', low); $('wsBar').classList.toggle('low', low);
      $('wsBar').firstChild.style.transform = 'scaleX(' + (left / this.total).toFixed(3) + ')';
      if (left <= 0) this.finish(this.sel || 'pistol', 'timeout');
    },
    stop() { AUD.cd(false); if (this.timer) { clearInterval(this.timer); this.timer = null; } },
    finish(k, how) {                                   // the only way a selection completes: guarded so a match can never start twice
      if (this.done) return;
      this.done = true; this.stop(); $('wsel').hidden = true;
      if (this.opts && this.opts.onDone) this.opts.onDone(WEAPONS[k] && !isLocked(k) ? k : 'pistol', how);
    },
    back() { if (this.done) return; this.done = true; this.stop(); $('wsel').hidden = true; if (this.opts && this.opts.onBack) this.opts.onBack(); },
    close() { this.done = true; this.stop(); if (this.built) $('wsel').hidden = true; }   // silent: no callbacks
  };
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !WeaponSelect.done) e.preventDefault(); });   // no Back / ESC cancel during weapon selection


  // =====================  Map selection (Play vs Robot now, Multiplayer 1V1 later)  =====================
  // MapSelect.open({ subtitle, onDone(mapId), onBack }) -> the choice is stored in S.map (saved), which ArenaScene reads once at create, so
  // it stays the same through weapon selection, every match of the Best-of-3 and PLAY AGAIN. A future online service can pass m.map instead.
  const MapSelect = {
    built: false, done: true, sel: 'neon', opts: null,
    build() {
      if (this.built) return; this.built = true;
      const st = document.createElement('style');
      st.textContent = '#msel .card{text-align:center}#msel .wsub{margin:-2px 0 8px;font-size:12px;color:#ffb347;letter-spacing:.12em}' +
        '#msel .card{width:min(94vw,860px);max-width:none}#msGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}' +
        '.mcard{display:block;font:inherit;color:#fff;background:#181a45;border:3px solid #3b4aa0;border-radius:12px;padding:8px;cursor:pointer;text-align:center}' +
        '.mcard.sel{border-color:#ffb347;box-shadow:0 0 16px rgba(255,138,31,.7)}.mcard:hover{filter:brightness(1.12)}' +
        '.mcard .mimg{display:block;width:100%;aspect-ratio:16/9;border-radius:8px;border:2px solid #101028;background:#26306e center/cover no-repeat}' +
        '.mcard b{display:block;margin:6px 0 2px;font-size:15px;letter-spacing:.06em}.mcard span{display:block;min-height:30px;font:11px Arial,sans-serif;color:#bcd7ff}' +
        '.mcard i{display:inline-block;margin-top:4px;padding:5px 16px;font-style:normal;font-weight:bold;font-size:13px;border-radius:8px;background:linear-gradient(#2f7bff,#1a4fd0);border:2px solid #9cc2ff}' +
        '.mcard.sel i{background:linear-gradient(#ff9d3b,#e0600b);border-color:#ffd29b}' +
        '#msDiff{margin:10px 0 2px}#msDiff .dlab{font-size:12px;letter-spacing:.12em;color:#ffb347;margin-bottom:6px}#msDiffRow{display:flex;gap:6px;justify-content:center;flex-wrap:wrap}' +
        '.dbtn{font:bold 13px Arial,sans-serif;letter-spacing:.04em;color:#fff;background:#181a45;border:3px solid #3b4aa0;border-radius:10px;padding:8px 12px;min-height:40px;cursor:pointer}' +
        '.dbtn.sel{border-color:#ffb347;background:linear-gradient(#ff9d3b,#e0600b);box-shadow:0 0 12px rgba(255,138,31,.7)}.dbtn:hover{filter:brightness(1.12)}' +
        '#msDiffDesc{min-height:15px;margin-top:6px;font:12px Arial,sans-serif;color:#bcd7ff}' +
        '@media (max-width:520px),(orientation:portrait){#msGrid{grid-template-columns:1fr}.dbtn{flex:1 1 30%}}' +
        '@media (max-height:780px) and (min-height:481px) and (min-width:521px){.mcard span{display:none}.mcard{padding:6px}}' +
        '@media (max-height:660px) and (min-height:481px) and (min-width:521px){.mcard .mimg{aspect-ratio:21/9}.mcard b{font-size:13px;margin:4px 0 1px}.mcard i{padding:3px 14px;font-size:12px}#msel .btn{min-height:40px}}' +
        '@media (max-height:480px){#msDiff{margin:4px 0 0}#msDiff .dlab{display:none}.dbtn{padding:3px 8px;min-height:30px;font-size:11px;border-width:2px}#msDiffDesc{display:none}#msel{padding:4px}#msel .card{padding:8px}#msel h2{margin:0 0 2px;font-size:15px}#msel .wsub{margin:0 0 4px;font-size:10px}#msGrid{gap:6px;grid-template-columns:none;grid-auto-flow:column;grid-auto-columns:calc((100% - 18px) / 4.35);overflow-x:auto;overflow-y:hidden;padding-bottom:4px;-webkit-overflow-scrolling:touch;touch-action:pan-x}#msGrid::-webkit-scrollbar{height:5px}#msGrid::-webkit-scrollbar-thumb{background:#3b4aa0;border-radius:3px}' +
        '.mcard{padding:3px}.mcard b{margin:3px 0 0;font-size:11px;line-height:1.1}.mcard span{display:none}.mcard i{margin-top:2px;padding:2px 12px;font-size:11px}#msel .row{margin-top:6px}#msel .btn{min-height:38px;padding:6px 16px}}';
      document.head.appendChild(st);
      const el = document.createElement('div'); el.id = 'msel'; el.className = 'panel'; el.hidden = true;
      el.innerHTML = '<div class="card wide"><h2>CHOOSE YOUR MAP</h2><div class="wsub" id="msSub"></div><div id="msGrid" role="radiogroup" aria-label="Map"></div>' +
        '<div id="msDiff" hidden><div class="dlab">ROBOT DIFFICULTY</div><div id="msDiffRow" role="radiogroup" aria-label="Robot difficulty"></div><div id="msDiffDesc"></div></div>' +
        '<div class="row"><button id="msBack" class="btn sm alt">BACK</button><button id="msOk" class="btn sm">CONTINUE</button></div></div>';
      $('ui').appendChild(el);
      Object.keys(MAPS).forEach((k) => {
        const c = document.createElement('button');
        c.className = 'mcard'; c.dataset.m = k; c.setAttribute('role', 'radio'); c.setAttribute('aria-checked', 'false');
        c.innerHTML = '<div class="mimg"></div><b></b><span></span><i>SELECT</i>';
        c.querySelector('b').textContent = MAPS[k].name; c.querySelector('span').textContent = MAPS[k].blurb;
        if (MAPS[k].preview) c.querySelector('.mimg').style.backgroundImage = 'url(' + MAPS[k].preview + ')';
        c.onclick = () => this.pick(k);
        $('msGrid').appendChild(c);
      });
      DIFF_KEYS.forEach((k) => {
        const d = document.createElement('button'); d.className = 'dbtn'; d.dataset.d = k; d.setAttribute('role', 'radio'); d.textContent = DIFFS[k].name;
        d.onclick = () => this.pickDiff(k); $('msDiffRow').appendChild(d);
      });
      $('msOk').onclick = () => this.finish();
      $('msBack').onclick = () => this.back();
    },
    open(opts) {
      this.build(); this.opts = opts || {}; this.done = false; this.sel = MAPS[S.map] ? S.map : 'neon';
      $('msSub').textContent = this.opts.subtitle || ''; $('msSub').hidden = !this.opts.subtitle;
      $('msDiff').hidden = !this.opts.difficulty;      // difficulty exists for Play vs Robot only - never shown for Multiplayer
      this.paint(); $('msel').hidden = false;
    },
    pickDiff(k) { if (this.done || !DIFFS[k]) return; S.difficulty = k; save(); AUD.sfx('click', () => beep(700, 0.05, 'square'), 'ui'); this.paint(); },
    pick(k) { if (this.done || !MAPS[k]) return; this.sel = k; AUD.sfx('click', () => beep(700, 0.05, 'square'), 'ui'); this.paint(); },
    paint() {
      document.querySelectorAll('#msGrid .mcard').forEach((c) => {
        const on = c.dataset.m === this.sel;
        c.classList.toggle('sel', on); c.setAttribute('aria-checked', on ? 'true' : 'false'); c.querySelector('i').textContent = on ? 'SELECTED' : 'SELECT';
      });
      const dk = DIFFS[S.difficulty] ? S.difficulty : 'normal';
      document.querySelectorAll('#msDiffRow .dbtn').forEach((d) => { const on = d.dataset.d === dk; d.classList.toggle('sel', on); d.setAttribute('aria-checked', on ? 'true' : 'false'); });
      $('msDiffDesc').textContent = DIFFS[dk].desc;
    },
    finish() {
      if (this.done) return; this.done = true; $('msel').hidden = true;
      S.map = MAPS[this.sel] ? this.sel : 'neon'; save();
      if (this.opts && this.opts.onDone) this.opts.onDone(S.map);
    },
    back() { if (this.done) return; this.done = true; $('msel').hidden = true; if (this.opts && this.opts.onBack) this.opts.onBack(); }
  };
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !MapSelect.done) MapSelect.back(); });
  BR.maps = MapSelect;

  $('mmCancel').onclick = () => { if (Matchmaking.state === 'cancelled' || Matchmaking.state === 'failed') { if (Matchmaking.priv) { Matchmaking.close(); $('mp').hidden = false; } else Matchmaking.start(); } else Matchmaking.cancel(); };   // after a private match ends there is no 'search again': it returns to the menu
  $('mmBack').onclick = () => Matchmaking.close();
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('mm').hidden) Matchmaking.close(); });

  // ---- Mouse input tracked directly from the browser, so a short click is never missed between frames ----
  const M = { down: false, latch: false, latchAt: 0, has: false, cx: 0, cy: 0 };
  const onUI = (e) => !!(e.target && e.target.closest && e.target.closest('button, .panel, input, #touch'));
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' || e.button !== 0 || onUI(e)) return; if (plWanted() && !plActive()) plRequest(); M.down = true; M.latch = true; M.latchAt = performance.now(); });
  window.addEventListener('pointerup', (e) => { if (e.button === 0) M.down = false; });
  window.addEventListener('pointercancel', () => { M.down = false; });
  window.addEventListener('blur', () => { M.down = false; M.latch = false; });
  window.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch' && !plActive()) { M.has = true; M.cx = e.clientX; M.cy = e.clientY; } });

  // ---- Pointer lock (the real browser Pointer Lock API; desktop only) ----
  // While a match is live the mouse is locked to the game canvas, and the browser hides the cursor. A locked mouse reports only movement,
  // so the aim point is a virtual cursor that starts where the real cursor was and follows the mouse 1:1 (same sensitivity as before).
  // ESC / pause / the series-end screen release the lock (cursor back); RESUME, PLAY and clicking the game screen lock it again.
  const PL = { quiet: false, lostAt: 0, warned: false };
  const plEl = () => (game && game.canvas) || null;
  const plActive = () => !!document.pointerLockElement && document.pointerLockElement === plEl();
  const plWanted = () => !isTouch && document.body.classList.contains('ingame') && !paused && !BR.over && !BR.selecting;
  function plFailed() {
    if (PL.warned || !plWanted()) return;
    PL.warned = true; toast('The browser did not allow mouse lock. Click the game screen to try again.');
  }
  function plRequest() {
    const el = plEl();
    if (isTouch || !el || !el.requestPointerLock || plActive()) return;
    if (navigator.userActivation && !navigator.userActivation.isActive) return;   // no recent click/key: the browser would refuse; clicking the game screen locks instead
    try { const r = el.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) { plFailed(); }   // failures also arrive as 'pointerlockerror'
  }
  function plRelease() {
    if (!plActive()) return;
    PL.quiet = true;                                  // tells the change handler this release was deliberate
    try { document.exitPointerLock(); } catch (e) { PL.quiet = false; }
  }
  document.addEventListener('pointerlockchange', () => {
    if (plActive()) return;
    M.down = false;
    if (PL.quiet) { PL.quiet = false; return; }
    PL.lostAt = performance.now();                    // released by ESC, alt-tab or the browser: show the cursor and pause
    if (document.body.classList.contains('ingame') && !paused && !BR.over && !BR.selecting) setPause(true);
  });
  document.addEventListener('pointerlockerror', plFailed);
  window.addEventListener('mousemove', (e) => {
    if (!plActive()) return;
    const r = game.canvas.getBoundingClientRect();
    if (!M.has) { M.has = true; M.cx = r.left + r.width / 2; M.cy = r.top + r.height / 2; }
    M.cx = Math.min(r.right, Math.max(r.left, M.cx + e.movementX)); M.cy = Math.min(r.bottom, Math.max(r.top, M.cy + e.movementY));
  });
  function worldPointer(sc) {   // browser mouse position -> arena coordinates (works with any zoom / pixel ratio)
    const c = sc.game.canvas, r = c.getBoundingClientRect(), p = sc.cameras.main.getWorldPoint((M.cx - r.left) * c.width / r.width, (M.cy - r.top) * c.height / r.height);
    return [p.x, p.y];
  }

  // ---- Swept collision helpers: does the path (x0,y0)->(x0+dx,y0+dy) touch a rectangle, and where? ----
  const SW = { t0: 0, t1: 1 };
  function slab(o, d, lo, hi) {
    if (d === 0) return o >= lo && o <= hi;
    let a = (lo - o) / d, b = (hi - o) / d;
    if (a > b) { const t = a; a = b; b = t; }
    if (a > SW.t0) SW.t0 = a;
    if (b < SW.t1) SW.t1 = b;
    return SW.t0 <= SW.t1;
  }
  // Fraction (0..1) along the path where it first touches the box, or null. 'pad' grows the box by the bullet radius.
  function segBox(x0, y0, x1, y1, l, r, t, b, pad) {
    SW.t0 = 0; SW.t1 = 1;
    if (slab(x0, x1 - x0, l - pad, r + pad) && slab(y0, y1 - y0, t - pad, b + pad)) return SW.t0;
    return null;
  }

  // ---- Scene helpers ----
  function fitCamera(sc) {
    const cam = sc.cameras.main, w = sc.scale.width, h = sc.scale.height;
    const pad = isTouch && sc.sys.settings.key === 'Arena' ? 64 : 0;   // touch: leave a strip under the floor for the controls
    cam.setViewport(0, 0, w, h); cam.setZoom(Math.min(w / W, h / (H + pad))); cam.centerOn(W / 2, H / 2 + pad / 2);
  }
  function bindFit(sc) {
    const f = () => fitCamera(sc);
    fitCamera(sc); sc.scale.on('resize', f);
    sc.events.once('shutdown', () => sc.scale.off('resize', f));
  }
  function drawBackground(sc) {
    const g = sc.add.graphics().setDepth(-10);
    g.fillGradientStyle(0x2a86ff, 0x2a86ff, 0xcdf0ff, 0xcdf0ff, 1); g.fillRect(-1100, -1100, 3200, 1600);
    [[98, 0.12], [70, 0.2], [48, 1]].forEach(([r, a]) => { g.fillStyle(0xffa23b, a); g.fillCircle(790, 110, r); });
    g.fillStyle(0xffe08a, 0.9); g.fillCircle(778, 98, 26);
    g.fillStyle(0x7a5bd6, 0.55);
    [[-240, 270, 460], [120, 230, 480], [520, 300, 560], [860, 270, 480], [1180, 260, 440]].forEach(([cx, h, w]) => g.fillEllipse(cx, 500, w, h * 2));
    g.fillStyle(0xffffff, 0.14);
    [[-240, 270, 460], [120, 230, 480], [520, 300, 560], [860, 270, 480], [1180, 260, 440]].forEach(([cx, h, w]) => g.fillEllipse(cx - w * 0.08, 500 + 24, w * 0.7, h * 2 - 40));
    for (let i = 0; i < 34; i++) {                                          // industrial skyline
      const x = -620 + i * 66, w = 30 + ((i * 37) % 28), h = 60 + ((i * 53) % 110);
      g.fillStyle(0x23305e, 0.55); g.fillRect(x, 500 - h, w, h);
      for (let j = 0; j < 3; j++) { g.fillStyle(((i + j) % 2) ? 0x27e8ff : 0xffb347, 0.7); g.fillRect(x + 6 + (j % 2) * 10, 500 - h + 12 + j * 18, 4, 4); }
    }
    [[110, 60], [620, 70], [-300, 64]].forEach(([x, w]) => { g.fillStyle(0x2c3a70, 0.7); g.fillPoints([{ x, y: 500 }, { x: x + w, y: 500 }, { x: x + w - 12, y: 400 }, { x: x + 12, y: 400 }], true); g.fillStyle(0xdbe8ff, 0.35); g.fillEllipse(x + w / 2, 396, w - 8, 10); });
    g.fillStyle(0x1a6bff, 0.35);
    [[-110, 160, 440], [760, 150, 480], [1200, 160, 440]].forEach(([cx, h, w]) => g.fillEllipse(cx, 500, w, h * 2));
    g.fillStyle(0x2d2646, 1); g.fillRect(-1100, 500, 3200, 900);                // ground outside the arena
    g.fillStyle(0x5a4a8a, 1); g.fillRect(-1100, 500, 3200, 6); g.fillStyle(0x27e8ff, 0.8); g.fillRect(-1100, 506, 3200, 2);
    for (let i = 0; i < 12; i++) { g.fillStyle(0x251f3d, 0.5); g.fillRect(-1100, 548 + i * 60, 3200, 16); }
    [-26, W].forEach((x) => {                                                  // arena edge pillars
      g.fillStyle(0x2b2748, 1); g.fillRect(x, -400, 26, 900); g.lineStyle(3, OUT, 1); g.strokeRect(x, -400, 26, 900);
      for (let y = -400; y < 480; y += 40) { g.fillStyle(0xffc83b, 1); g.fillRect(x + 3, y, 20, 12); }
      g.fillStyle(0x27e8ff, 1); g.fillRect(x < 0 ? x + 22 : x, -400, 4, 900);
    });
    for (let i = 0; i < 4; i++) {
      const c = sc.add.image(100 + i * 260, 60 + (i % 2) * 40, 'cloud').setAlpha(0.92).setDepth(-9);
      sc.tweens.add({ targets: c, x: c.x + 120, duration: 11000 + i * 2200, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
    [[130, 398], [650, 398]].forEach(([x, y], i) => { const b = sc.add.circle(x + 30, y, 4, 0xff3355).setDepth(-9); sc.tweens.add({ targets: b, alpha: 0.15, duration: 700, yoyo: true, repeat: -1, delay: i * 300 }); });
  }

  // =====================  NATURE ARENA artwork  =====================
  // Everything is painted ONCE into a handful of cached canvas textures (sky, mountains, hills, rock tile, one foreground sheet, two trees,
  // water), so the running map is ~25 images and 4 scrolling water strips: no per-frame drawing, no particles. The rocks are painted from
  // MAPS.nature.solids, the very list that builds the collision boxes, so what you see is what you stand on and what bullets hit.
  const NG = { out: '#16261c', grass: ['#9be05f', '#69c042', '#43933a'], rock: ['#bdb1a2', '#968b7e', '#6f665d', '#4b4640'] };
  function natRng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function natBlob(c, x, y, r, fill, line, lw) { c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fillStyle = fill; c.fill(); if (line) { c.lineWidth = lw || 2.5; c.strokeStyle = line; c.stroke(); } }
  function natRound(c, l, t, r, b, tl, tr, br, bl) {
    c.beginPath(); c.moveTo(l + tl, t); c.lineTo(r - tr, t); c.quadraticCurveTo(r, t, r, t + tr); c.lineTo(r, b - br); c.quadraticCurveTo(r, b, r - br, b);
    c.lineTo(l + bl, b); c.quadraticCurveTo(l, b, l, b - bl); c.lineTo(l, t + tl); c.quadraticCurveTo(l, t, l + tl, t); c.closePath();
  }
  // layered cartoon foliage clump: outlined blobs painted back to front, each with a lit crescent and a few leaf dots
  function natFoliage(c, cx, cy, rx, ry, n, rng, pal) {
    const bl = [];
    for (let i = 0; i < n; i++) { const a = rng() * 6.2832, d = Math.sqrt(rng()); bl.push([cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d, (0.2 + rng() * 0.16) * (rx + ry) * 0.5]); }
    bl.sort((p, q) => p[1] - q[1]);
    bl.forEach(([x, y, r], i) => {
      const k = (y - (cy - ry)) / (ry * 2);
      natBlob(c, x, y, r, k > 0.55 ? pal[2] : pal[1], NG.out, 2.4);
      c.save(); c.beginPath(); c.arc(x, y, r - 1.2, 0, 6.2832); c.clip();
      c.fillStyle = k < 0.5 ? pal[0] : pal[1]; c.beginPath(); c.arc(x - r * 0.22, y - r * 0.28, r * 0.78, 0, 6.2832); c.fill();
      c.fillStyle = 'rgba(255,255,210,0.28)'; c.beginPath(); c.arc(x - r * 0.35, y - r * 0.42, r * 0.38, 0, 6.2832); c.fill();
      c.restore();
    });
  }
  function natTree(sc, key, W2, H2, spec) {
    const rng = natRng(spec.seed), t = sc.textures.createCanvas(key, W2 * 2, H2 * 2), c = t.getContext('2d');
    c.setTransform(2, 0, 0, 2, 0, 0); c.lineJoin = 'round'; c.lineCap = 'round';
    const bx = spec.bx, by = H2 - 4, pal = spec.pal;
    const trunk = (pts, w0, w1) => {                                       // tapered trunk / branch along a centre line
      const L = [], R = [];
      pts.forEach((p, i) => { const k = i / (pts.length - 1), w = (w0 + (w1 - w0) * k) / 2, q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)];
        let dx = q[0] - o[0], dy = q[1] - o[1]; const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m; L.push([p[0] - dy * w, p[1] + dx * w]); R.push([p[0] + dy * w, p[1] - dx * w]); });
      c.beginPath(); c.moveTo(L[0][0], L[0][1]); L.forEach((p) => c.lineTo(p[0], p[1])); R.reverse().forEach((p) => c.lineTo(p[0], p[1])); c.closePath();
      c.fillStyle = '#8a5b34'; c.fill(); c.lineWidth = 2.6; c.strokeStyle = NG.out; c.stroke();
      c.save(); c.clip(); c.fillStyle = 'rgba(255,214,150,0.30)'; c.beginPath(); c.moveTo(L[0][0], L[0][1]); L.forEach((p) => c.lineTo(p[0], p[1])); c.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]); c.lineTo(pts[0][0], pts[0][1]); c.fill();
      c.fillStyle = 'rgba(60,30,10,0.30)'; c.beginPath(); c.moveTo(R[R.length - 1][0], R[R.length - 1][1]); R.forEach((p) => c.lineTo(p[0], p[1])); c.lineTo(pts[0][0], pts[0][1]); c.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]); c.fill();
      c.strokeStyle = 'rgba(60,32,12,0.55)'; c.lineWidth = 1.2; for (let i = 1; i < pts.length - 1; i++) { c.beginPath(); c.moveTo(pts[i][0] - 2, pts[i][1] - 5); c.lineTo(pts[i][0] + 1, pts[i][1] + 7); c.stroke(); }
      c.restore();
    };
    spec.branches.forEach((b) => trunk(b, 6, 2.5));                        // branches first (behind the trunk)
    trunk(spec.trunk, spec.tw[0], spec.tw[1]);
    c.fillStyle = '#8a5b34'; natRound(c, bx - spec.tw[0] * 0.75, by - 8, bx + spec.tw[0] * 0.75, by + 3, 4, 4, 0, 0); c.fill(); c.lineWidth = 2.4; c.strokeStyle = NG.out; c.stroke();   // root flare
    spec.crowns.forEach(([x, y, rx, ry, n]) => natFoliage(c, x, y, rx, ry, n, rng, pal));
    for (let i = 0; i < 9; i++) { const x = spec.crowns[0][0] + (rng() - 0.5) * 110, y = spec.crowns[0][1] + 18 + rng() * 40; natBlob(c, x, y, 2.4, pal[0], NG.out, 1.2); }   // stray leaves
    t.refresh();
  }
  function natureTextures(sc) {
    const tm = sc.textures; if (tm.exists('natFore')) return;
    const mk = (key, w, h, fn) => { const t = tm.createCanvas(key, w, h), c = t.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round'; fn(c); t.refresh(); return t; };
    // ---- sky: a 1-px-wide gradient, stretched ----
    mk('natSky', 4, 1100, (c) => { const g = c.createLinearGradient(0, 0, 0, 1100); g.addColorStop(0, '#3f9bf0'); g.addColorStop(0.5, '#86cdf7'); g.addColorStop(0.8, '#cdeefb'); g.addColorStop(1, '#eaf9f0'); c.fillStyle = g; c.fillRect(0, 0, 4, 1100); });
    // ---- sun glow + a few soft light beams ----
    mk('natSun', 640, 560, (c) => {
      const g = c.createRadialGradient(320, 140, 8, 320, 140, 260); g.addColorStop(0, 'rgba(255,250,214,0.95)'); g.addColorStop(0.12, 'rgba(255,240,170,0.55)'); g.addColorStop(1, 'rgba(255,240,170,0)');
      c.fillStyle = g; c.fillRect(0, 0, 640, 560);
      [[-0.55, 0.07], [-0.3, 0.09], [-0.08, 0.06], [0.2, 0.07]].forEach(([a, al]) => {
        const g2 = c.createLinearGradient(320, 140, 320 + Math.sin(a) * 420, 140 + Math.cos(a) * 420); g2.addColorStop(0, 'rgba(255,248,200,' + al * 2 + ')'); g2.addColorStop(1, 'rgba(255,248,200,0)');
        c.fillStyle = g2; c.beginPath(); c.moveTo(320, 140); c.lineTo(320 + Math.sin(a - 0.07) * 460, 140 + Math.cos(a - 0.07) * 460); c.lineTo(320 + Math.sin(a + 0.07) * 460, 140 + Math.cos(a + 0.07) * 460); c.fill();
      });
      natBlob(c, 320, 140, 30, '#fffbe0'); natBlob(c, 320, 140, 22, '#fff6b8');
    });
    // ---- distant mountains (1200x240, shown x2) with a faint waterfall ----
    mk('natMount', 1200, 240, (c) => {
      const peaks = [[60, 120, 150], [210, 70, 190], [380, 130, 170], [540, 55, 210], [720, 115, 180], [880, 75, 200], [1040, 125, 170], [1170, 90, 150]];
      const g = c.createLinearGradient(0, 40, 0, 240); g.addColorStop(0, '#8fb2cf'); g.addColorStop(1, '#bfdcdc');
      c.fillStyle = g; c.beginPath(); c.moveTo(0, 240); peaks.forEach(([x, y, w]) => { c.lineTo(x - w * 0.55, 240); c.lineTo(x - w * 0.08, y + 6); c.lineTo(x, y); c.lineTo(x + w * 0.1, y + 8); }); c.lineTo(1200, 240); c.closePath(); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.28)'; peaks.forEach(([x, y, w]) => { c.beginPath(); c.moveTo(x, y); c.lineTo(x - w * 0.22, y + 60); c.lineTo(x - w * 0.05, y + 48); c.lineTo(x + w * 0.03, y + 70); c.lineTo(x + w * 0.02, y + 6); c.fill(); });
      c.fillStyle = 'rgba(90,120,160,0.22)'; peaks.forEach(([x, y, w]) => { c.beginPath(); c.moveTo(x, y); c.lineTo(x + w * 0.5, 240); c.lineTo(x + w * 0.1, 240); c.lineTo(x + w * 0.06, y + 50); c.fill(); });
      c.fillStyle = 'rgba(255,255,255,0.8)'; c.fillRect(760, 118, 5, 92); c.fillStyle = 'rgba(255,255,255,0.4)'; c.fillRect(758, 118, 9, 92); natBlob(c, 762, 212, 11, 'rgba(255,255,255,0.55)');
    });
    // ---- rolling green hills with far trees (1200x200, shown x2) ----
    mk('natHills', 1200, 200, (c) => {
      const r = natRng(11);
      const ridge = (base, amp, f, col1, col2, ph) => {
        const g = c.createLinearGradient(0, base - amp, 0, 200); g.addColorStop(0, col1); g.addColorStop(1, col2); c.fillStyle = g; c.beginPath(); c.moveTo(0, 200);
        for (let x = 0; x <= 1200; x += 10) c.lineTo(x, base - amp * (0.5 + 0.5 * Math.sin(x * f + ph)) - amp * 0.25 * Math.sin(x * f * 2.7 + ph * 2));
        c.lineTo(1200, 200); c.closePath(); c.fill();
      };
      ridge(110, 60, 0.011, '#8ccf86', '#6fb871', 0.4);
      for (let i = 0; i < 46; i++) { const x = r() * 1200, y = 70 + r() * 44, s = 5 + r() * 7; natBlob(c, x, y, s, '#6fbf75'); natBlob(c, x - s * 0.25, y - s * 0.3, s * 0.6, '#86d286'); }
      ridge(150, 46, 0.017, '#6cbd5f', '#4f9f4d', 2.1);
      for (let i = 0; i < 40; i++) { const x = r() * 1200, y = 112 + r() * 40, s = 6 + r() * 7; c.fillStyle = '#6b4a2e'; c.fillRect(x - 1, y, 2, s * 0.9); natBlob(c, x, y, s, '#4f9a4a'); natBlob(c, x - s * 0.25, y - s * 0.3, s * 0.62, '#6fbb5c'); }
      const hz = c.createLinearGradient(0, 120, 0, 200); hz.addColorStop(0, 'rgba(225,248,255,0)'); hz.addColorStop(1, 'rgba(225,248,255,0.32)'); c.fillStyle = hz; c.fillRect(0, 120, 1200, 80);
    });
    // ---- seamless rock texture (512px = 256 world units) ----
    mk('natRockTile', 512, 512, (c) => {
      const r = natRng(3); c.fillStyle = NG.rock[1]; c.fillRect(0, 0, 512, 512);
      const wrap = (fn) => { for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) fn(ox, oy); };
      for (let i = 0; i < 26; i++) { const x = r() * 512, y = r() * 512, rad = 40 + r() * 70, lt = r() < 0.5; wrap((ox, oy) => { const g = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad); g.addColorStop(0, lt ? 'rgba(255,240,215,0.16)' : 'rgba(40,30,25,0.18)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2); }); }
      c.lineCap = 'round';
      for (let i = 0; i < 9; i++) { const y = 20 + i * 56 + r() * 20; c.strokeStyle = 'rgba(50,40,34,0.20)'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, y); for (let x = 0; x <= 512; x += 64) c.lineTo(x, y + (r() - 0.5) * 12); c.lineTo(512, y); c.stroke(); }
      for (let i = 0; i < 16; i++) { const x = r() * 512, y = r() * 512; let px = x, py = y; const pts = [[x, y]]; for (let k = 0; k < 4; k++) { px += (r() - 0.5) * 36; py += 14 + r() * 20; pts.push([px, py]); }
        wrap((ox, oy) => { c.strokeStyle = 'rgba(35,28,24,0.55)'; c.lineWidth = 2.4; c.beginPath(); pts.forEach((p, k) => (k ? c.lineTo(p[0] + ox, p[1] + oy) : c.moveTo(p[0] + ox, p[1] + oy))); c.stroke(); c.strokeStyle = 'rgba(255,238,210,0.18)'; c.lineWidth = 1.2; c.beginPath(); pts.forEach((p, k) => (k ? c.lineTo(p[0] + ox + 2, p[1] + oy + 2) : c.moveTo(p[0] + ox + 2, p[1] + oy + 2))); c.stroke(); }); }
      for (let i = 0; i < 34; i++) { const x = r() * 512, y = r() * 512, rw = 7 + r() * 13, rh = rw * (0.55 + r() * 0.2);
        wrap((ox, oy) => { c.beginPath(); c.ellipse(x + ox, y + oy, rw, rh, 0, 0, 6.2832); c.fillStyle = 'rgba(205,194,178,0.30)'; c.fill(); c.lineWidth = 2; c.strokeStyle = 'rgba(40,32,28,0.45)'; c.stroke(); c.beginPath(); c.ellipse(x + ox - rw * 0.2, y + oy - rh * 0.3, rw * 0.5, rh * 0.35, 0, 0, 6.2832); c.fillStyle = 'rgba(255,245,225,0.2)'; c.fill(); }); }
      for (let i = 0; i < 40; i++) { const x = r() * 512, y = r() * 512; wrap((ox, oy) => { c.fillStyle = 'rgba(90,140,70,0.28)'; c.beginPath(); c.ellipse(x + ox, y + oy, 5 + r() * 4, 2.5, 0, 0, 6.2832); c.fill(); }); }
    });
    // ---- waterfall strip (16x64, tiles vertically) ----
    mk('natWater', 16, 64, (c) => {
      const g = c.createLinearGradient(0, 0, 16, 0); g.addColorStop(0, '#2f9fd1'); g.addColorStop(0.5, '#7fd6f2'); g.addColorStop(1, '#3aa8da'); c.fillStyle = g; c.fillRect(0, 0, 16, 64);
      const r = natRng(5); c.fillStyle = 'rgba(255,255,255,0.75)';
      [[3, 0, 3, 30], [8, 18, 2, 40], [12, 6, 2.5, 26], [6, 46, 2, 18], [1.5, 40, 1.5, 22]].forEach(([x, y, w, h]) => { [0, 64, -64].forEach((o) => { c.beginPath(); c.moveTo(x, y + o); c.lineTo(x + w, y + o); c.lineTo(x + w, y + h + o); c.lineTo(x, y + h + o); c.fill(); }); });
      c.fillStyle = 'rgba(20,90,130,0.55)'; c.fillRect(0, 0, 1.4, 64); c.fillRect(14.6, 0, 1.4, 64);
    });
    // ---- darkening strip below the playfield (rocks fade into the deep earth colour) ----
    mk('natFade', 4, 128, (c) => { const g = c.createLinearGradient(0, 0, 0, 128); g.addColorStop(0, 'rgba(32,30,36,0)'); g.addColorStop(1, 'rgba(32,30,36,1)'); c.fillStyle = g; c.fillRect(0, 0, 4, 128); });
    // ---- the two big trees ----
    natTree(sc, 'natTreeA', 150, 330, { seed: 21, bx: 62, tw: [20, 11], pal: ['#a6e36a', '#6bc247', '#3f9438'],
      trunk: [[62, 326], [60, 280], [66, 240], [62, 200], [58, 168]], branches: [[[62, 262], [84, 244], [104, 226]], [[62, 222], [40, 206], [24, 192]], [[60, 190], [76, 172], [92, 160]]],
      crowns: [[62, 130, 62, 64, 15], [88, 168, 40, 36, 8], [34, 172, 38, 34, 8], [62, 98, 40, 34, 7]] });
    natTree(sc, 'natTreeB', 150, 330, { seed: 33, bx: 88, tw: [22, 11], pal: ['#9fdc66', '#62b940', '#3a8a36'],
      trunk: [[88, 326], [92, 286], [86, 246], [92, 208], [96, 176]], branches: [[[90, 268], [66, 248], [46, 228]], [[90, 224], [112, 206], [130, 192]], [[94, 196], [78, 178], [66, 164]]],
      crowns: [[96, 134, 58, 66, 15], [64, 174, 38, 34, 8], [126, 170, 36, 34, 8], [96, 100, 38, 34, 7]] });
    // ---- foreground sheet: rocks, grass, bushes, flowers, vines. World x -40..1000, y 270..660, painted at 2x ----
    const FX = -40, FY = 270, FW = 1040, FH = 390;
    mk('natFore', FW * 2, FH * 2, (c) => {
      const r = natRng(9), S2 = MAPS.nature.solids;
      c.setTransform(2, 0, 0, 2, -FX * 2, -FY * 2);
      const pat = c.createPattern(tm.get('natRockTile').getSourceImage(), 'repeat'); pat.setTransform(new DOMMatrix().scale(0.5));
      const rockFill = (y0, y1) => {
        c.fillStyle = pat; c.fillRect(-60, y0 - 20, 1100, y1 - y0 + 40);
        const g = c.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, 'rgba(255,235,200,0.20)'); g.addColorStop(0.18, 'rgba(255,235,200,0)'); g.addColorStop(0.55, 'rgba(20,15,25,0.12)'); g.addColorStop(1, 'rgba(20,15,25,0.5)');
        c.fillStyle = g; c.fillRect(-60, y0 - 20, 1100, y1 - y0 + 40);
      };
      const tufts = (x0, x1, y, dense) => { for (let x = x0 + 3; x < x1 - 2; x += dense + r() * 4) { const h = 2 + r() * 3.4; c.fillStyle = r() < 0.5 ? NG.grass[1] : NG.grass[0]; c.beginPath(); c.moveTo(x - 2, y + 0.6); c.lineTo(x + (r() - 0.5) * 2, y - h); c.lineTo(x + 2, y + 0.6); c.fill(); } };
      const scallops = (x0, x1, y, th) => {                                    // grass lip: a green band with a hanging, uneven lower edge
        c.fillStyle = NG.grass[1]; c.fillRect(x0, y - 2, x1 - x0, th);
        for (let x = x0; x < x1; x += 5 + r() * 4) { const d = 3 + r() * 6; natBlob(c, x + 3, y + th - 1, 3 + r() * 1.5, NG.grass[1]); c.fillRect(x + 1.5, y + th - 1, 3, d); natBlob(c, x + 3, y + th - 1 + d, 2.2, NG.grass[2]); }
        c.fillStyle = NG.grass[0]; c.fillRect(x0, y - 2, x1 - x0, 3.5); c.fillStyle = 'rgba(30,80,40,0.35)'; c.fillRect(x0, y + th - 3, x1 - x0, 2);
      };
      // soft cast shadows on the ground under the floating ledges
      const shadow = (cx, cy, w, h, a) => { c.save(); c.translate(cx, cy); c.scale(1, h / w); const g = c.createRadialGradient(0, 0, 0, 0, 0, w / 2); g.addColorStop(0, 'rgba(10,40,20,' + a + ')'); g.addColorStop(1, 'rgba(10,40,20,0)'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, w / 2, 0, 6.2832); c.fill(); c.restore(); };
      // ---- ground silhouette: left plateau, valley floor, right plateau ----
      const gr = S2.filter((s) => s[4] === 'ground').sort((a, b) => a[0] - b[0]), PL = gr[0], VA = gr[1], PR = gr[2];
      const topY = PL[1], valY = VA[1], rad = 11;
      const ground = () => {
        c.beginPath(); c.moveTo(-70, 720); c.lineTo(-70, topY); c.lineTo(PL[0] + PL[2] - rad, topY); c.quadraticCurveTo(PL[0] + PL[2], topY, PL[0] + PL[2], topY + rad);
        c.lineTo(VA[0], valY - 9); c.quadraticCurveTo(VA[0], valY, VA[0] + 9, valY); c.lineTo(VA[0] + VA[2] - 9, valY); c.quadraticCurveTo(VA[0] + VA[2], valY, VA[0] + VA[2], valY - 9);
        c.lineTo(PR[0], topY + rad); c.quadraticCurveTo(PR[0], topY, PR[0] + rad, topY); c.lineTo(1030, topY); c.lineTo(1030, 720); c.closePath();
      };
      // valley shadows first (they sit on the grass of the valley floor, drawn after fill below)
      c.save(); ground(); c.clip(); rockFill(topY, 660);
      // big chunky stones, to read as rock not a flat wall
      c.lineWidth = 2.2; c.strokeStyle = 'rgba(35,28,24,0.5)';
      for (let i = 0; i < 70; i++) { const x = -40 + r() * 1040, y = 480 + r() * 170, w = 34 + r() * 50, h = 20 + r() * 22; natRound(c, x, y, x + w, y + h, 9, 12, 8, 10); c.stroke(); }
      // grass caps: thick on the tops, a thin mossy skin down the cliff faces
      c.lineJoin = 'round'; c.lineCap = 'butt';
      scallops(-60, PL[0] + PL[2] - 4, topY, 11); scallops(PR[0] + 4, 1030, topY, 11); scallops(VA[0] + 6, VA[0] + VA[2] - 6, valY, 11);
      for (const [x, y0, y1, dir] of [[PL[0] + PL[2], topY + 8, valY, -1], [PR[0], topY + 8, valY, 1]]) {            // moss on the two cliff faces
        c.fillStyle = NG.grass[2]; for (let y = y0; y < y1; y += 4) { const w = 2 + r() * 4.5 * (1 - (y - y0) / (y1 - y0)); c.fillRect(dir < 0 ? x - w : x, y, w, 4); }
      }
      c.restore();
      c.save(); ground(); c.lineWidth = 3; c.strokeStyle = NG.out; c.stroke(); c.restore();
      // grass blades on the tops (drawn after the outline so they overlap it)
      tufts(-40, PL[0] + PL[2] - 8, topY, 5); tufts(PR[0] + 8, 1000, topY, 5); tufts(VA[0] + 10, VA[0] + VA[2] - 10, valY, 5);
      // shadows on the valley floor
      shadow(310, valY + 4, 130, 14, 0.30); shadow(610, valY + 4, 130, 14, 0.30); shadow(480, valY + 4, 160, 14, 0.28);
      shadow(150, topY + 3, 120, 11, 0.3); shadow(810, topY + 3, 120, 11, 0.3);
      // ---- floating ledges / stepping stones ----
      const slab = (s) => {
        const [l, t, w, h] = s, rr = l + w, b = t + h, cr = Math.min(10, h / 2);
        c.save(); natRound(c, l, t, rr, b, cr, cr, h * 0.5, h * 0.5); c.clip();
        rockFill(t, b + 20); c.lineWidth = 2; c.strokeStyle = 'rgba(35,28,24,0.45)';
        for (let x = l + 6; x < rr - 14; x += 22 + r() * 12) { natRound(c, x, t + 12, x + 18 + r() * 8, b - 3, 5, 6, 5, 6); c.stroke(); }
        const g = c.createLinearGradient(0, t, 0, b); g.addColorStop(0.45, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(20,15,25,0.45)'); c.fillStyle = g; c.fillRect(l, t, w, h);
        scallops(l - 2, rr + 2, t, Math.min(10, h * 0.42)); c.restore();
        natRound(c, l, t, rr, b, cr, cr, h * 0.5, h * 0.5); c.lineWidth = 3; c.strokeStyle = NG.out; c.stroke();
        tufts(l + 4, rr - 3, t, 5);
        c.fillStyle = 'rgba(15,40,25,0.22)'; natRound(c, l + 6, b - 1, rr - 6, b + 7, 0, 0, 7, 7); c.fill();   // a soft shaded lip under the stone
      };
      S2.filter((s) => s[4] === 'plat').forEach(slab);
      // ---- boulders (solid cover) ----
      const boulder = (s) => {
        const [l, t, w, h] = s, rr = l + w, b = t + h, cr = Math.min(11, h / 2.4);
        c.save(); natRound(c, l, t, rr, b, cr, cr, 3, 3); c.clip(); rockFill(t - 6, b + 10);
        c.lineWidth = 2; c.strokeStyle = 'rgba(35,28,24,0.5)'; natRound(c, l + w * 0.12, t + h * 0.34, l + w * 0.58, b - 3, 7, 9, 5, 6); c.stroke(); natRound(c, l + w * 0.55, t + h * 0.5, rr - 2, b - 3, 7, 8, 3, 6); c.stroke();
        scallops(l - 2, rr + 2, t, 7); c.restore();
        natRound(c, l, t, rr, b, cr, cr, 3, 3); c.lineWidth = 3; c.strokeStyle = NG.out; c.stroke(); tufts(l + 4, rr - 3, t, 5);
      };
      S2.filter((s) => s[4] === 'bunker' || s[4] === 'crate').forEach(boulder);
      // ---- splashes where the water lands ----
      [[402, 380], [429, valY], [558, 380], [531, valY]].forEach(([x, y]) => { c.fillStyle = 'rgba(255,255,255,0.8)'; [[-8, 0, 4], [0, -2, 5.5], [8, 0, 4], [-3, -5, 3], [4, -5, 2.6]].forEach(([dx, dy, rr]) => natBlob(c, x + dx, y + dy + 1, rr, 'rgba(235,250,255,0.85)')); });
      // ---- bushes, flowers, mushrooms, ferns ----
      const bush = (x, y, s, fl) => {
        natBlob(c, x - 9 * s, y - 6 * s, 8 * s, NG.grass[2], NG.out, 2); natBlob(c, x + 9 * s, y - 6 * s, 8 * s, NG.grass[2], NG.out, 2); natBlob(c, x, y - 10 * s, 11 * s, NG.grass[1], NG.out, 2.2);
        c.save(); c.beginPath(); c.arc(x, y - 10 * s, 11 * s - 1, 0, 6.2832); c.clip(); natBlob(c, x - 3 * s, y - 14 * s, 8 * s, NG.grass[0]); c.restore();
        for (let i = 0; i < 3; i++) natBlob(c, x - 6 * s + i * 6 * s, y - 14 * s + (i % 2) * 5 * s, 1.7 * s, fl || '#fff3a8');
      };
      const flower = (x, y, col, h) => { c.strokeStyle = '#3b8a38'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(x, y + 2); c.lineTo(x + (r() - 0.5) * 2, y - h); c.stroke(); const fx = x, fy = y - h; for (let k = 0; k < 5; k++) natBlob(c, fx + Math.cos(k * 1.2566) * 2.4, fy + Math.sin(k * 1.2566) * 2.4, 1.9, col); natBlob(c, fx, fy, 1.5, '#ffd23b'); };
      const fern = (x, y, s) => { c.strokeStyle = NG.out; c.lineWidth = 3.4; for (let k = -2; k <= 2; k++) { c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + k * 6 * s, y - 14 * s, x + k * 11 * s, y - (9 - Math.abs(k) * 1.5) * s); c.stroke(); }
        c.strokeStyle = NG.grass[1]; c.lineWidth = 1.8; for (let k = -2; k <= 2; k++) { c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + k * 6 * s, y - 14 * s, x + k * 11 * s, y - (9 - Math.abs(k) * 1.5) * s); c.stroke(); } };
      const shroom = (x, y) => { c.fillStyle = '#f2e8d4'; c.fillRect(x - 1.6, y - 5, 3.2, 5); c.beginPath(); c.ellipse(x, y - 5, 5, 3.4, 0, Math.PI, 0); c.fillStyle = '#d9473f'; c.fill(); c.lineWidth = 1.6; c.strokeStyle = NG.out; c.stroke(); natBlob(c, x - 1.6, y - 6.6, 0.9, '#fff'); natBlob(c, x + 1.8, y - 6, 0.8, '#fff'); };
      const vine = (x, y, len, side) => { c.strokeStyle = '#2f6d33'; c.lineWidth = 1.8; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + side * 3, y + len * 0.5, x - side * 1, y + len); c.stroke();
        for (let k = 1; k <= Math.floor(len / 7); k++) { const yy = y + k * 7, xx = x + side * Math.sin(k) * 1.6; natBlob(c, xx + 3, yy, 2.5, NG.grass[1], NG.out, 1); natBlob(c, xx - 3, yy + 3, 2.2, NG.grass[0], NG.out, 1); } };
      // plateau tops
      bush(176, topY, 1.1, '#ff9fc2'); bush(26, topY, 0.9, '#fff3a8'); bush(936, topY, 0.9, '#fff3a8'); bush(786, topY, 1.1, '#ff9fc2');
      fern(196, topY, 0.9); fern(764, topY, 0.9); fern(120, topY, 0.8); fern(840, topY, 0.8);
      shroom(206, topY); shroom(754, topY);
      // valley floor
      bush(380, valY, 0.95, '#c8a7ff'); bush(580, valY, 0.95, '#c8a7ff'); fern(330, valY, 0.9); fern(630, valY, 0.9); shroom(412, valY); shroom(548, valY);
      // bushes / ferns on the ledges
      bush(325, 380, 0.7, '#fff3a8'); bush(635, 380, 0.7, '#fff3a8'); fern(440, 290, 0.75); fern(520, 290, 0.75); bush(110, 335, 0.7, '#ff9fc2'); bush(850, 335, 0.7, '#ff9fc2');
      // flowers scattered on every grass top (kept below 14 px so they never read as obstacles)
      const cols = ['#ffffff', '#ffe46b', '#ff8fb8', '#b69bff', '#7fd0ff'];
      [[60, topY], [88, topY], [148, topY], [226 - 8, topY], [770, topY], [812, topY], [870, topY], [900, topY], [300, valY], [350, valY], [596, valY], [640, valY], [676, valY], [292, valY], [392, valY], [570, valY],
        [312, 380], [370, 380], [552, 380], [620, 380], [430, 290], [532, 290], [120, 335], [180, 335], [770, 335], [840, 335], [232, 360], [262, 360], [698, 360], [726, 360]]
        .forEach(([x, y], i) => flower(x, y, cols[i % 5], 6 + r() * 7));
      // hanging vines under the ledges and a few on the cliff faces
      [[100, 361, 18, 1], [140, 361, 26, -1], [196, 361, 16, 1], [760, 361, 16, -1], [820, 361, 26, 1], [858, 361, 18, -1], [305, 406, 20, 1], [350, 406, 28, -1], [410, 406, 16, 1], [550, 406, 16, -1], [610, 406, 28, 1], [655, 406, 20, -1],
        [424, 316, 22, 1], [470, 316, 16, -1], [500, 316, 20, 1], [540, 316, 24, -1], [228, 382, 14, 1], [266, 382, 18, -1], [694, 382, 18, 1], [732, 382, 14, -1]].forEach((v) => vine(...v));
      // faint deep-earth fade is a separate sprite; nothing else to paint here
    });
  }
  function drawNatureBackground(sc) {
    natureTextures(sc);
    const im = (x, y, k, d, s) => sc.add.image(x, y, k).setOrigin(0, 0).setScale(s || 1).setDepth(d);
    sc.add.image(-1100, -500, 'natSky').setOrigin(0, 0).setDisplaySize(3200, 1100).setDepth(-10);
    im(470, -30, 'natSun', -9.9);
    im(-720, 20, 'natMount', -9.5, 2); im(-720, 110, 'natHills', -8.5, 2);
    for (let i = 0; i < 4; i++) {
      const c = sc.add.image(100 + i * 260, 50 + (i % 2) * 40, 'cloud').setAlpha(0.95).setDepth(-9.7);
      sc.tweens.add({ targets: c, x: c.x + 120, duration: 11000 + i * 2200, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
    // cliff walls just outside the arena (match the invisible world edge), deep earth below
    [[-1024, -1], [W, 1]].forEach(([x]) => { sc.add.tileSprite(x, -512, 1024, 1700, 'natRockTile').setOrigin(0, 0).setTileScale(0.5, 0.5).setTint(0xb8b2c0).setDepth(1.05); });
    sc.add.rectangle(-1100, 648, 3200, 900, 0x201e24).setOrigin(0, 0).setDepth(0.6);
    [-3, W].forEach((x) => sc.add.rectangle(x, -512, 3, 1200, 0x16261c).setOrigin(0, 0).setDepth(1.2));
    [-12, W].forEach((x) => sc.add.rectangle(x, -512, 12, 1200, 0x69c042, 0.35).setOrigin(0, 0).setDepth(1.1));
  }

  // =====================  DESERT RUINS artwork  =====================
  // Same approach as the Nature Arena: painted once into cached canvas textures from MAPS.desert.solids (so the visible stone is the collision),
  // plus 16 tiny drifting dust motes. Large ruins / buildings are hazy BACKGROUND layers; only the stone blocks, steps and crates are solid.
  const DG = { out: '#2b1a12', sand: ['#f7dc95', '#e8bb68', '#bd7d3f', '#6e4426'], stone: ['#ecd09a', '#cfa366', '#a67842', '#6d4a2b'] };
  function desertTextures(sc) {
    const tm = sc.textures; if (tm.exists('desFore')) return;
    const mk = (key, w, h, fn) => { const t = tm.createCanvas(key, w, h), c = t.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round'; fn(c); t.refresh(); return t; };
    const lin = (c, x0, y0, x1, y1, st) => { const g = c.createLinearGradient(x0, y0, x1, y1); st.forEach(([o, col]) => g.addColorStop(o, col)); return g; };
    const rr = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath(); };
    const blob = (c, x, y, r, f) => { c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fillStyle = f; c.fill(); };
    // ---- sky: violet -> magenta -> orange -> gold ----
    mk('desSky', 4, 1100, (c) => { c.fillStyle = lin(c, 0, 0, 0, 1100, [[0, '#2a2468'], [0.3, '#7a3a8c'], [0.46, '#d6577a'], [0.58, '#ff8a4a'], [0.7, '#ffbd62'], [1, '#ffe2a0']]); c.fillRect(0, 0, 4, 1100); });
    mk('desSun', 700, 600, (c) => {
      const g = c.createRadialGradient(350, 300, 10, 350, 300, 300); g.addColorStop(0, 'rgba(255,240,190,0.95)'); g.addColorStop(0.15, 'rgba(255,190,100,0.6)'); g.addColorStop(0.5, 'rgba(255,120,70,0.2)'); g.addColorStop(1, 'rgba(255,120,70,0)'); c.fillStyle = g; c.fillRect(0, 0, 700, 600);
      [-0.8, -0.45, -0.15, 0.15, 0.45, 0.8].forEach((a) => { const g2 = c.createLinearGradient(350, 300, 350 + Math.sin(a) * 330, 300 - Math.cos(a) * 330); g2.addColorStop(0, 'rgba(255,225,150,0.20)'); g2.addColorStop(1, 'rgba(255,225,150,0)'); c.fillStyle = g2; c.beginPath(); c.moveTo(350, 300); c.lineTo(350 + Math.sin(a - 0.06) * 340, 300 - Math.cos(a - 0.06) * 340); c.lineTo(350 + Math.sin(a + 0.06) * 340, 300 - Math.cos(a + 0.06) * 340); c.fill(); });
      blob(c, 350, 300, 44, '#fff1c0'); blob(c, 350, 300, 36, '#ffe28a');
    });
    // ---- streaky sunset clouds (1200x260, shown x2) ----
    mk('desClouds', 1200, 260, (c) => {
      const r = natRng(41);
      for (let i = 0; i < 13; i++) {
        const x = r() * 1200, y = 30 + r() * 190, w = 140 + r() * 260, h = 10 + r() * 16;
        c.fillStyle = 'rgba(120,50,110,0.55)'; c.beginPath(); c.ellipse(x, y, w, h, 0, 0, 6.2832); c.fill();
        c.fillStyle = 'rgba(255,150,100,0.85)'; c.beginPath(); c.ellipse(x - w * 0.05, y + h * 0.35, w * 0.9, h * 0.55, 0, 0, 6.2832); c.fill();
        c.fillStyle = 'rgba(255,225,160,0.8)'; c.beginPath(); c.ellipse(x - w * 0.1, y + h * 0.55, w * 0.55, h * 0.25, 0, 0, 6.2832); c.fill();
        c.fillStyle = 'rgba(160,70,120,0.45)'; c.beginPath(); c.ellipse(x + w * 0.35, y - h * 0.3, w * 0.4, h * 0.35, 0, 0, 6.2832); c.fill();
      }
    });
    // ---- layered far mountains and mesas (1200x260, x2) ----
    mk('desMount', 1200, 260, (c) => {
      const ridge = (pts, col1, col2, base) => { c.fillStyle = lin(c, 0, base - 150, 0, 260, [[0, col1], [1, col2]]); c.beginPath(); c.moveTo(0, 260); pts.forEach(([x, y]) => c.lineTo(x, y)); c.lineTo(1200, 260); c.closePath(); c.fill(); };
      const jag = (seed, base, amp, step) => { const r2 = natRng(seed), p = []; for (let x = 0; x <= 1200; x += step) p.push([x, base - amp * (0.25 + 0.75 * r2()) * (0.6 + 0.4 * Math.sin(x * 0.01 + seed))]); return p; };
      ridge(jag(5, 150, 70, 26), '#b45d8e', '#d27a8a', 150);
      ridge(jag(9, 178, 56, 18), '#9c4f8e', '#bf6a86', 178);
      c.fillStyle = 'rgba(255,170,110,0.22)'; for (let x = 40; x < 1200; x += 90) { c.beginPath(); c.moveTo(x, 150 - ((x * 7) % 40)); c.lineTo(x - 22, 200); c.lineTo(x - 6, 200); c.closePath(); c.fill(); }
      // flat-topped mesas
      [[110, 170, 130, 70], [520, 160, 170, 90], [900, 175, 150, 75]].forEach(([x, y, w, h]) => { c.fillStyle = lin(c, 0, y, 0, y + h, [[0, '#8a3f66'], [1, '#b0587a']]); c.beginPath(); c.moveTo(x - w * 0.6, 260); c.lineTo(x - w * 0.42, y + 12); c.lineTo(x - w * 0.36, y); c.lineTo(x + w * 0.36, y); c.lineTo(x + w * 0.42, y + 12); c.lineTo(x + w * 0.6, 260); c.closePath(); c.fill(); c.fillStyle = 'rgba(40,10,50,0.22)'; c.fillRect(x + w * 0.05, y, w * 0.32, 260 - y); });
      c.fillStyle = 'rgba(255,190,120,0.25)'; c.fillRect(0, 200, 1200, 60);
    });
    // ---- golden dunes with far ruins on the ridge (1200x200, x2) ----
    mk('desDunes', 1200, 200, (c) => {
      const ridge = (base, amp, f, ph, c1, c2) => { c.fillStyle = lin(c, 0, base - amp, 0, 200, [[0, c1], [1, c2]]); c.beginPath(); c.moveTo(0, 200); for (let x = 0; x <= 1200; x += 8) c.lineTo(x, base - amp * (0.5 + 0.5 * Math.sin(x * f + ph)) - amp * 0.3 * Math.sin(x * f * 2.3 + ph * 1.7)); c.lineTo(1200, 200); c.closePath(); c.fill(); };
      ridge(100, 46, 0.0085, 0.6, '#f6b66a', '#e69048');
      // tiny distant ruins on the far dunes: obelisk, broken arch, stepped pyramid
      c.fillStyle = '#c47a52'; c.fillRect(205, 36, 7, 54); c.beginPath(); c.moveTo(205, 36); c.lineTo(208.5, 26); c.lineTo(212, 36); c.fill();
      c.beginPath(); c.moveTo(430, 96); c.lineTo(430, 56); c.arc(448, 56, 18, Math.PI, 0); c.lineTo(466, 96); c.lineTo(460, 96); c.lineTo(460, 60); c.arc(448, 56, 12, 0, Math.PI, true); c.lineTo(436, 96); c.fill();
      [[820, 96, 90], [832, 82, 66], [846, 68, 38]].forEach(([x, y, w]) => c.fillRect(x - w / 2 + 40, y - 14, w, 14));
      c.fillStyle = 'rgba(255,200,130,0.3)'; c.fillRect(0, 60, 1200, 60);
      ridge(140, 40, 0.011, 2.4, '#eca25a', '#d27d3c');
      ridge(172, 24, 0.016, 4.1, '#dd8c47', '#b9692f');
      c.strokeStyle = 'rgba(255,225,160,0.4)'; c.lineWidth = 1.3; for (let i = 0; i < 20; i++) { const x = (i * 163) % 1200; c.beginPath(); c.moveTo(x, 150 + (i % 3) * 8); c.quadraticCurveTo(x + 30, 143 + (i % 3) * 8, x + 64, 150 + (i % 3) * 8); c.stroke(); }
    });
    // ---- seamless sandstone tile (512px = 256 world units) ----
    mk('desRockTile', 512, 512, (c) => {
      const r = natRng(13); c.fillStyle = DG.stone[2]; c.fillRect(0, 0, 512, 512);
      const wrap = (fn) => { for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) fn(ox, oy); };
      for (let i = 0; i < 24; i++) { const x = r() * 512, y = r() * 512, rad = 40 + r() * 70, lt = r() < 0.5; wrap((ox, oy) => { const g = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad); g.addColorStop(0, lt ? 'rgba(255,230,170,0.18)' : 'rgba(70,35,20,0.20)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2); }); }
      for (let i = 0; i < 12; i++) { const y = 10 + i * 42 + r() * 14; c.strokeStyle = i % 2 ? 'rgba(80,45,25,0.28)' : 'rgba(255,230,170,0.20)'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, y); for (let x = 0; x <= 512; x += 64) c.lineTo(x, y + (r() - 0.5) * 9); c.lineTo(512, y); c.stroke(); }
      for (let i = 0; i < 12; i++) { const x = r() * 512, y = r() * 512; let px = x, py = y; const pts = [[x, y]]; for (let k = 0; k < 4; k++) { px += (r() - 0.5) * 30; py += 14 + r() * 18; pts.push([px, py]); } wrap((ox, oy) => { c.strokeStyle = 'rgba(45,25,14,0.55)'; c.lineWidth = 2.3; c.beginPath(); pts.forEach((p, k) => (k ? c.lineTo(p[0] + ox, p[1] + oy) : c.moveTo(p[0] + ox, p[1] + oy))); c.stroke(); }); }
      for (let i = 0; i < 60; i++) { const x = r() * 512, y = r() * 512; wrap((ox, oy) => { c.fillStyle = r() < 0.5 ? 'rgba(255,235,185,0.26)' : 'rgba(60,32,18,0.28)'; c.fillRect(x + ox, y + oy, 2 + r() * 3, 2); }); }
    });
    mk('desFade', 4, 128, (c) => { c.fillStyle = lin(c, 0, 0, 0, 128, [[0, 'rgba(42,26,20,0)'], [1, 'rgba(42,26,20,1)']]); c.fillRect(0, 0, 4, 128); });
    mk('dustMote', 8, 8, (c) => { const g = c.createRadialGradient(4, 4, 0, 4, 4, 4); g.addColorStop(0, 'rgba(255,236,190,0.95)'); g.addColorStop(1, 'rgba(255,220,160,0)'); c.fillStyle = g; c.fillRect(0, 0, 8, 8); });
    // ---- hazy back ruins & abandoned buildings (x -40..1000, y 230..520), painted at 1.5x ----
    mk('desBack', 1040 * 1.5, 290 * 1.5, (c) => {
      c.setTransform(1.5, 0, 0, 1.5, 60, -230 * 1.5);
      const r = natRng(77), brick = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); c.strokeStyle = 'rgba(60,30,18,0.35)'; c.lineWidth = 1; for (let yy = y + 9; yy < y + h; yy += 9) { c.beginPath(); c.moveTo(x, yy); c.lineTo(x + w, yy); c.stroke(); for (let xx = x + ((yy / 9) % 2 ? 6 : 14); xx < x + w; xx += 16) { c.beginPath(); c.moveTo(xx, yy - 9); c.lineTo(xx, yy); c.stroke(); } } };
      const pillar = (x, base, h, w, broken) => { c.fillStyle = lin(c, x, 0, x + w, 0, [[0, '#d6b07a'], [0.55, '#b98a56'], [1, '#7e5636']]); c.beginPath(); c.moveTo(x, base); c.lineTo(x, base - h); if (broken) { c.lineTo(x + w * 0.3, base - h - 8); c.lineTo(x + w * 0.55, base - h + 6); c.lineTo(x + w * 0.8, base - h - 5); } else { c.lineTo(x + w, base - h); } c.lineTo(x + w, base - h + 4); c.lineTo(x + w, base); c.closePath(); c.fill(); c.strokeStyle = DG.out; c.lineWidth = 2; c.stroke(); c.strokeStyle = 'rgba(60,30,18,0.35)'; c.lineWidth = 1; for (let k = 1; k < 4; k++) { c.beginPath(); c.moveTo(x + w * k / 4, base); c.lineTo(x + w * k / 4, base - h + 6); c.stroke(); } c.fillStyle = '#a97848'; c.fillRect(x - 3, base - 8, w + 6, 8); c.strokeRect(x - 3, base - 8, w + 6, 8); };
      // left: abandoned adobe house with a collapsed corner
      c.beginPath(); c.moveTo(18, 500); c.lineTo(18, 372); c.lineTo(80, 364); c.lineTo(96, 372); c.lineTo(104, 386); c.lineTo(126, 378); c.lineTo(150, 392); c.lineTo(150, 500); c.closePath(); c.fillStyle = lin(c, 18, 0, 150, 0, [[0, '#e3bb84'], [1, '#b98857']]); c.fill(); c.lineWidth = 2.5; c.strokeStyle = DG.out; c.stroke();
      c.fillStyle = '#4a2b1e'; c.beginPath(); c.moveTo(52, 500); c.lineTo(52, 452); c.arc(68, 452, 16, Math.PI, 0); c.lineTo(84, 500); c.fill(); c.fillStyle = '#2e1a14'; c.fillRect(104, 410, 20, 24); c.strokeStyle = DG.out; c.strokeRect(104, 410, 20, 24);
      c.fillStyle = '#7a4a28'; for (const bx of [24, 44, 64]) { c.fillRect(bx, 364 + (bx % 3), 4, 12); } c.fillStyle = 'rgba(255,225,160,0.4)'; c.fillRect(20, 374, 44, 4);
      brick(150, 430, 36, 70, '#c79a63'); c.strokeStyle = DG.out; c.lineWidth = 2; c.strokeRect(150, 430, 36, 70);
      // centre-left: a row of broken pillars + lintel remains
      pillar(228, 500, 150, 22, true); pillar(268, 500, 96, 22, true); pillar(300, 500, 170, 22, false);
      c.fillStyle = '#c59a62'; c.fillRect(224, 340, 106, 14); c.strokeStyle = DG.out; c.lineWidth = 2; c.strokeRect(224, 340, 106, 14);
      // centre: a mighty ruined gate/arch
      brick(396, 360, 28, 140, '#cda06a'); c.strokeRect(396, 360, 28, 140); brick(556, 340, 28, 160, '#cda06a'); c.strokeRect(556, 340, 28, 160);
      c.fillStyle = '#cda06a'; c.beginPath(); c.moveTo(396, 360); c.arc(480, 360, 84, Math.PI, Math.PI * 1.46); c.lineTo(424 + 12, 330); c.lineTo(424, 360); c.closePath(); c.fill(); c.stroke();
      // right: temple wall with arched windows
      brick(766, 396, 170, 104, '#d2a46c'); c.strokeStyle = DG.out; c.lineWidth = 2.5; c.strokeRect(766, 396, 170, 104);
      c.fillStyle = '#6d3f5e'; for (const ax of [782, 828, 874]) { c.beginPath(); c.moveTo(ax, 460); c.lineTo(ax, 428); c.arc(ax + 14, 428, 14, Math.PI, 0); c.lineTo(ax + 28, 460); c.closePath(); c.fill(); c.stroke(); }
      c.fillStyle = '#d2a46c'; c.beginPath(); c.moveTo(766, 396); c.lineTo(790, 380); c.lineTo(806, 392); c.lineTo(850, 372); c.lineTo(880, 388); c.lineTo(936, 396); c.closePath(); c.fill(); c.stroke();
      pillar(740, 500, 120, 20, true); pillar(944, 500, 84, 20, true);
      // fallen drums and rubble at the foot of the ruins
      [[200, 6], [350, 5], [610, 7], [700, 5], [960, 6]].forEach(([x, s]) => { c.fillStyle = '#c4975e'; c.beginPath(); c.ellipse(x, 497, s * 2.4, s, 0, 0, 6.2832); c.fill(); c.strokeStyle = DG.out; c.lineWidth = 1.6; c.stroke(); });
      // dry palms behind the right ruin
      const palm = (x, y, h, lean) => { c.strokeStyle = '#6a4326'; c.lineWidth = 3.4; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + lean * 0.4, y - h * 0.6, x + lean, y - h); c.stroke(); for (let k = -3; k <= 3; k++) { c.strokeStyle = k % 2 ? '#7f8a3c' : '#9aa045'; c.lineWidth = 3; c.beginPath(); c.moveTo(x + lean, y - h); c.quadraticCurveTo(x + lean + k * 9, y - h - 14 + Math.abs(k) * 3, x + lean + k * 16, y - h + 8 + Math.abs(k) * 4); c.stroke(); } };
      palm(730, 500, 74, 10); palm(-6, 500, 60, -8);
      c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-atop'; c.fillStyle = 'rgba(255,150,120,0.22)'; c.fillRect(0, 0, 1040 * 1.5, 290 * 1.5); c.globalCompositeOperation = 'source-over';
    });
    // ---- foreground sheet: sand, steps, stone blocks, crates, plants. World x -40..1000, y 250..660, painted at 2x ----
    const FX = -40, FY = 220, FW = 1040, FH = 440;
    mk('desFore', FW * 2, FH * 2, (c) => {
      const r = natRng(19), S2 = MAPS.desert.solids;
      c.setTransform(2, 0, 0, 2, -FX * 2, -FY * 2);
      const pat = c.createPattern(tm.get('desRockTile').getSourceImage(), 'repeat'); pat.setTransform(new DOMMatrix().scale(0.5));
      const brickLines = (l, t, rr2, b, bh, bw) => { c.strokeStyle = 'rgba(60,30,16,0.55)'; c.lineWidth = 1.5; let row = 0; for (let y = t + bh; y < b; y += bh, row++) { c.beginPath(); c.moveTo(l, y); c.lineTo(rr2, y); c.stroke(); for (let x = l + (row % 2 ? bw * 0.5 : bw * 0.9); x < rr2; x += bw) { c.beginPath(); c.moveTo(x, y - bh); c.lineTo(x, y); c.stroke(); } }
        c.strokeStyle = 'rgba(255,235,180,0.25)'; row = 0; for (let y = t + bh; y < b; y += bh, row++) { c.beginPath(); c.moveTo(l, y + 1.4); c.lineTo(rr2, y + 1.4); c.stroke(); } };
      const stoneFill = (l, t, rr2, b) => { c.fillStyle = pat; c.fillRect(l - 4, t - 4, rr2 - l + 8, b - t + 8); const g = c.createLinearGradient(0, t, 0, b); g.addColorStop(0, 'rgba(255,235,180,0.30)'); g.addColorStop(0.3, 'rgba(255,235,180,0)'); g.addColorStop(1, 'rgba(60,25,15,0.42)'); c.fillStyle = g; c.fillRect(l - 4, t - 4, rr2 - l + 8, b - t + 8); };
      const sandLip = (x0, x1, y, th) => { c.fillStyle = DG.sand[1]; c.fillRect(x0, y - 1, x1 - x0, th); for (let x = x0; x < x1; x += 6 + r() * 5) { const d = 2 + r() * 5; blobS(x + 3, y + th - 1, 3 + r() * 1.5); c.fillRect(x + 1.5, y + th - 1, 3, d); blobS(x + 3, y + th - 1 + d, 2); } c.fillStyle = DG.sand[0]; c.fillRect(x0, y - 1, x1 - x0, 3); c.fillStyle = 'rgba(110,60,25,0.35)'; c.fillRect(x0, y + th - 3, x1 - x0, 1.6); };
      const blobS = (x, y, rad) => { c.beginPath(); c.arc(x, y, rad, 0, 6.2832); c.fillStyle = DG.sand[1]; c.fill(); };
      const tufts = (x0, x1, y, dense) => { for (let x = x0 + 3; x < x1 - 2; x += dense + r() * 5) { const h = 2 + r() * 3.4; c.fillStyle = r() < 0.5 ? '#c9a24f' : '#a3813a'; c.beginPath(); c.moveTo(x - 1.6, y + 0.6); c.lineTo(x + (r() - 0.5) * 3, y - h); c.lineTo(x + 1.6, y + 0.6); c.fill(); } };
      const shadow = (cx, cy, w, h, a) => { c.save(); c.translate(cx, cy); c.scale(1, h / w); const g = c.createRadialGradient(0, 0, 0, 0, 0, w / 2); g.addColorStop(0, 'rgba(70,25,40,' + a + ')'); g.addColorStop(1, 'rgba(70,25,40,0)'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, w / 2, 0, 6.2832); c.fill(); c.restore(); };
      // ---- sand floor ----
      const gnd = S2.find((s) => s[4] === 'ground' && s[2] >= 900), gy = gnd[1];
      c.fillStyle = lin(c, 0, gy, 0, 660, [[0, DG.sand[1]], [0.12, DG.sand[2]], [0.6, '#8a5530'], [1, DG.sand[3]]]); c.fillRect(-60, gy, 1100, 700 - gy);
      c.strokeStyle = 'rgba(255,230,160,0.22)'; c.lineWidth = 1.6; for (let i = 0; i < 46; i++) { const y = gy + 8 + r() * 120, x = -40 + r() * 1040, w = 30 + r() * 70; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + w / 2, y - 3, x + w, y); c.stroke(); }
      c.strokeStyle = 'rgba(70,35,18,0.30)'; for (let i = 0; i < 40; i++) { const y = gy + 20 + r() * 150, x = -40 + r() * 1040, w = 24 + r() * 60; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + w / 2, y + 3, x + w, y); c.stroke(); }
      for (let i = 0; i < 40; i++) { const x = -40 + r() * 1040, y = gy + 14 + r() * 140, s = 1.5 + r() * 3; c.fillStyle = r() < 0.5 ? 'rgba(255,230,170,0.5)' : 'rgba(80,40,20,0.45)'; c.beginPath(); c.ellipse(x, y, s * 1.4, s, 0, 0, 6.2832); c.fill(); }
      c.fillStyle = DG.sand[0]; c.fillRect(-60, gy, 1100, 5); c.fillStyle = 'rgba(255,255,230,0.5)'; c.fillRect(-60, gy, 1100, 1.6);
      c.fillStyle = DG.out; c.fillRect(-60, gy - 1.5, 1100, 3);
      tufts(-40, 1000, gy, 9);
      // soft shadows under the ledges / blocks on the sand
      S2.filter((s) => s[4] === 'plat').forEach((s) => shadow(s[0] + s[2] / 2 + 6, gy + 3, s[2] * 1.05, 11, 0.30));
      // ---- masonry: steps, stone ledges and the ruined centre block ----
      const masonry = (s, opt) => {
        const [l, t, w, h] = s, rr2 = l + w, b = t + h, cr = opt.cr;
        c.save(); rr(c, l, t, w, h, cr); c.clip(); stoneFill(l, t, rr2, b); brickLines(l, t, rr2, b, opt.bh, opt.bw);
        c.fillStyle = 'rgba(20,8,5,0.16)'; for (let i = 0; i < 3; i++) { const cx = l + 8 + r() * (w - 16), cy = t + 6 + r() * Math.max(4, h - 12); c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + 3 + r() * 5, cy + 5); c.lineTo(cx - 2, cy + 9); c.closePath(); c.fill(); }
        c.strokeStyle = 'rgba(40,20,10,0.6)'; c.lineWidth = 1.5; if (opt.crack) { c.beginPath(); c.moveTo(l + w * opt.crack, t + 3); c.lineTo(l + w * opt.crack + 3, t + h * 0.4); c.lineTo(l + w * opt.crack - 3, t + h * 0.7); c.lineTo(l + w * opt.crack + 2, b - 2); c.stroke(); }
        sandLip(l - 2, rr2 + 2, t, Math.min(8, h * 0.4)); c.restore();
        rr(c, l, t, w, h, cr); c.lineWidth = 3; c.strokeStyle = DG.out; c.stroke(); tufts(l + 4, rr2 - 3, t, 8);
        c.fillStyle = 'rgba(40,15,10,0.22)'; rr(c, l + 5, b - 1, w - 10, 7, 6); c.fill();
      };
      S2.filter((s) => s[4] === 'ground' && s[2] < 900).forEach((s) => masonry(s, { cr: 7, bh: 10, bw: 22, crack: 0.62 }));
      S2.filter((s) => s[4] === 'plat').forEach((s, i) => masonry(s, { cr: Math.min(8, s[3] / 2.4), bh: 9, bw: 20, crack: i % 2 ? 0.3 : 0.7 }));
      // ruined centre block (solid) – looks like a collapsed wall section
      S2.filter((s) => s[4] === 'bunker').forEach((s) => { masonry(s, { cr: 5, bh: 11, bw: 18, crack: 0.45 }); const [l, t, w] = s; c.fillStyle = 'rgba(20,8,5,0.35)'; c.beginPath(); c.moveTo(l + w - 14, t + 2); c.lineTo(l + w - 2, t + 2); c.lineTo(l + w - 2, t + 14); c.closePath(); c.fill(); });
      // ---- wooden crates (solid) ----
      S2.filter((s) => s[4] === 'crate').forEach((s) => {
        const [l, t, w, h] = s, rr2 = l + w, b = t + h; c.fillStyle = '#b07a42'; c.fillRect(l, t, w, h);
        c.fillStyle = 'rgba(255,225,160,0.22)'; c.fillRect(l, t, w, 4); c.fillStyle = 'rgba(50,25,10,0.25)'; c.fillRect(l, b - 5, w, 5);
        c.strokeStyle = 'rgba(60,30,12,0.7)'; c.lineWidth = 1.5; for (let k = 1; k < 4; k++) { c.beginPath(); c.moveTo(l, t + k * h / 4); c.lineTo(rr2, t + k * h / 4); c.stroke(); }
        c.strokeStyle = '#7a4b22'; c.lineWidth = 3.4; c.strokeRect(l + 2.5, t + 2.5, w - 5, h - 5); c.beginPath(); c.moveTo(l + 3, t + 3); c.lineTo(rr2 - 3, b - 3); c.moveTo(rr2 - 3, t + 3); c.lineTo(l + 3, b - 3); c.stroke();
        c.fillStyle = '#d8b377'; for (const [nx, ny] of [[l + 5, t + 5], [rr2 - 5, t + 5], [l + 5, b - 5], [rr2 - 5, b - 5]]) { c.beginPath(); c.arc(nx, ny, 1.4, 0, 6.2832); c.fill(); }
        c.lineWidth = 3; c.strokeStyle = DG.out; c.strokeRect(l, t, w, h); sandLip(l + 1, rr2 - 1, t, 4);
      });
      // ---- dry plants, cacti, bones: low decoration only (<= 24 px), never on a collision edge ----
      const bush = (x, y, s) => { c.strokeStyle = '#6b4a24'; c.lineWidth = 1.8; for (let k = -3; k <= 3; k++) { c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + k * 3 * s, y - 8 * s, x + k * 5.5 * s, y - (12 - Math.abs(k)) * s); c.stroke(); } c.strokeStyle = '#a68540'; c.lineWidth = 1.1; for (let k = -3; k <= 3; k++) { c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + k * 3 * s, y - 8 * s, x + k * 5.5 * s, y - (12 - Math.abs(k)) * s); c.stroke(); } };
      const cactus = (x, y, s) => { c.fillStyle = '#6fa352'; c.lineWidth = 2; c.strokeStyle = DG.out; rr(c, x - 4 * s, y - 20 * s, 8 * s, 20 * s, 4 * s); c.fill(); c.stroke(); rr(c, x + 3 * s, y - 14 * s, 7 * s, 5 * s, 2.5 * s); c.fill(); c.stroke(); rr(c, x + 7 * s, y - 20 * s, 4 * s, 9 * s, 2 * s); c.fill(); c.stroke(); rr(c, x - 10 * s, y - 11 * s, 7 * s, 5 * s, 2.5 * s); c.fill(); c.stroke(); rr(c, x - 10 * s, y - 16 * s, 4 * s, 8 * s, 2 * s); c.fill(); c.stroke(); c.strokeStyle = 'rgba(220,255,190,0.55)'; c.lineWidth = 0.8; c.beginPath(); c.moveTo(x - 1, y - 18 * s); c.lineTo(x - 1, y - 2); c.stroke(); c.fillStyle = '#ff8fb0'; blob(c, x, y - 21 * s, 1.8, '#ff8fb0'); };
      const barrel = (x, y, s) => { c.fillStyle = '#80b25a'; c.beginPath(); c.ellipse(x, y - 6 * s, 7 * s, 6.5 * s, 0, 0, 6.2832); c.fill(); c.lineWidth = 2; c.strokeStyle = DG.out; c.stroke(); c.strokeStyle = 'rgba(30,70,30,0.5)'; c.lineWidth = 1; for (const k of [-3, 0, 3]) { c.beginPath(); c.moveTo(x + k * s, y - 12 * s); c.lineTo(x + k * s * 0.9, y - 1); c.stroke(); } blob(c, x, y - 12.4 * s, 1.7, '#ffd23b'); };
      const bones = (x, y) => { c.strokeStyle = '#efe3c8'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, y - 2); c.lineTo(x + 12, y - 4); c.stroke(); blob(c, x - 1, y - 2, 2, '#efe3c8'); blob(c, x + 13, y - 4.5, 2, '#efe3c8'); };
      bush(176, gy, 1); bush(784, gy, 1); bush(228, gy, 0.8); bush(732, gy, 0.8); bush(448, gy, 0.7); bush(512, gy, 0.7); bush(330, gy, 0.8); bush(630, gy, 0.8);
      cactus(190, gy, 0.8); cactus(770, gy, 0.8); barrel(612, gy, 1); barrel(348, gy, 1); bones(250, gy); bones(704, gy);
      S2.filter((s) => s[4] === 'ground' && s[2] < 900).forEach((s) => { bush(s[0] + s[2] / 2 + (s[0] < 100 ? 30 : -30), s[1], 0.8); bones(s[0] + 20, s[1]); });
      S2.filter((s) => s[4] === 'plat').forEach((s, i) => { if (s[2] >= 90) { bush(s[0] + s[2] * 0.25, s[1], 0.6); } tufts(s[0] + 6, s[0] + s[2] - 6, s[1], 9); });
      // frayed rags / dry vines hanging under the stone ledges
      const rag = (x, y, len, col) => { c.fillStyle = col; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 10, y); c.lineTo(x + 9, y + len * 0.7); c.lineTo(x + 5, y + len); c.lineTo(x + 3, y + len * 0.8); c.lineTo(x + 1, y + len * 0.9); c.closePath(); c.fill(); c.lineWidth = 1.4; c.strokeStyle = DG.out; c.stroke(); };
      [[470, 264, 24, '#c9473c'], [212, 424, 16, '#3f7fb8'], [316, 424, 14, '#e0a03a'], [720, 424, 16, '#3f7fb8'], [630, 424, 14, '#e0a03a'], [380, 344, 15, '#c9473c'], [572, 344, 15, '#c9473c']].forEach((v) => rag(...v));
      const vine = (x, y, len, side) => { c.strokeStyle = '#6d5a2a'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + side * 3, y + len * 0.5, x - side, y + len); c.stroke(); for (let k = 1; k <= Math.floor(len / 8); k++) { blob(c, x + side * Math.sin(k) * 1.6 + 2.4, y + k * 8, 2.2, '#9aa045'); } };
      [[240, 424, 18, 1], [290, 424, 12, -1], [680, 424, 12, 1], [724, 424, 18, -1], [364, 344, 10, 1], [410, 344, 14, -1], [556, 344, 14, 1], [596, 344, 10, -1], [440, 264, 12, 1], [514, 264, 14, -1]].forEach((v) => vine(...v));
    });
  }
  function drawDesertBackground(sc) {
    desertTextures(sc);
    const im = (x, y, k, d, s) => sc.add.image(x, y, k).setOrigin(0, 0).setScale(s || 1).setDepth(d);
    sc.add.image(-1100, -500, 'desSky').setOrigin(0, 0).setDisplaySize(3200, 1100).setDepth(-10);
    im(240, -150, 'desSun', -9.9);                                                                      // sun low, behind the mountains
    const cl = im(-720, 20, 'desClouds', -9.8, 2); sc.tweens.add({ targets: cl, x: -640, duration: 26000, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    im(-720, 20, 'desMount', -9.5, 2); im(-720, 110, 'desDunes', -8.5, 2);
    im(-40, 230, 'desBack', -7, 1 / 1.5);
    [[-1024, 0], [W, 0]].forEach(([x]) => { sc.add.tileSprite(x, -512, 1024, 1700, 'desRockTile').setOrigin(0, 0).setTileScale(0.5, 0.5).setTint(0xd8c0b0).setDepth(1.05); });
    sc.add.rectangle(-1100, 648, 3200, 900, 0x2a1a14).setOrigin(0, 0).setDepth(0.6);
    [-3, W].forEach((x) => sc.add.rectangle(x, -512, 3, 1200, 0x2b1a12).setOrigin(0, 0).setDepth(1.2));
  }

  // =====================  UNDERGROUND BUNKER artwork  =====================
  // A believable concrete military installation (no sci-fi). Same method as the other maps: painted once into cached canvas textures,
  // and the SAME MAPS.bunker.solids list drives collision, bullets and the painted concrete / steel / crates, so what you see is what you stand on.
  // Decorations (pipes, cables, lamps, doors, shelves, signs) live only in the back layer and have no physics.
  const BK = { out: '#16181a', con: ['#9a9c9b', '#7b7e7f', '#5a5d5f', '#3a3d40'], steel: ['#4a5258', '#343a3f', '#23282c'], olive: ['#6c7658', '#505a40', '#363e2b'], yel: '#d8b22a', blk: '#1c1d1e' };
  function bunkerTextures(sc) {
    const tm = sc.textures; if (tm.exists('bunFore')) return;
    const mk = (key, w, h, fn) => { const t = tm.createCanvas(key, w, h), c = t.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round'; fn(c); t.refresh(); return t; };
    const lin = (c, x0, y0, x1, y1, st) => { const g = c.createLinearGradient(x0, y0, x1, y1); st.forEach(([o, col]) => g.addColorStop(o, col)); return g; };
    const S2 = MAPS.bunker.solids, K = 1.5;
    // hazard stripes (yellow / black diagonals) inside a rectangle
    const hazard = (c, x, y, w, h, step) => { c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.fillStyle = BK.yel; c.fillRect(x, y, w, h); c.fillStyle = BK.blk; for (let i = -h; i < w + h; i += step * 2) { c.beginPath(); c.moveTo(x + i, y + h); c.lineTo(x + i + step, y + h); c.lineTo(x + i + step + h, y); c.lineTo(x + i + h, y); c.closePath(); c.fill(); } c.restore(); };
    const speck = (c, r, x, y, w, h, n, a) => { for (let i = 0; i < n; i++) { c.fillStyle = r() < 0.5 ? 'rgba(255,255,255,' + a + ')' : 'rgba(0,0,0,' + a * 1.4 + ')'; const s = 0.6 + r() * 1.6; c.fillRect(x + r() * w, y + r() * h, s, s); } };
    const rivet = (c, x, y, col) => { c.fillStyle = col || '#8d949a'; c.beginPath(); c.arc(x, y, 1.5, 0, 6.2832); c.fill(); c.fillStyle = 'rgba(0,0,0,0.5)'; c.beginPath(); c.arc(x + 0.5, y + 0.7, 0.9, 0, 6.2832); c.fill(); };
    // tileable concrete for the huge outer wall (128x128)
    mk('bunTile', 128, 128, (c) => {
      const r = natRng(301); c.fillStyle = '#5c5f61'; c.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 420; i++) { const v = 70 + Math.floor(r() * 50); c.fillStyle = 'rgba(' + v + ',' + (v + 2) + ',' + (v + 3) + ',0.35)'; c.fillRect(r() * 128, r() * 128, 1 + r() * 3, 1 + r() * 3); }
      c.strokeStyle = 'rgba(20,22,24,0.55)'; c.lineWidth = 2; c.strokeRect(1, 1, 126, 126);
      c.fillStyle = 'rgba(0,0,0,0.25)'; for (const [x, y] of [[16, 16], [112, 16], [16, 112], [112, 112]]) { c.beginPath(); c.arc(x, y, 2.4, 0, 6.2832); c.fill(); }
    });
    mk('bunMote', 8, 8, (c) => { const g = c.createRadialGradient(4, 4, 0, 4, 4, 4); g.addColorStop(0, 'rgba(235,230,205,0.9)'); g.addColorStop(1, 'rgba(235,230,205,0)'); c.fillStyle = g; c.fillRect(0, 0, 8, 8); });
    mk('bunGlow', 64, 64, (c) => { const g = c.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,236,190,0.55)'); g.addColorStop(0.4, 'rgba(255,226,170,0.18)'); g.addColorStop(1, 'rgba(255,220,160,0)'); c.fillStyle = g; c.fillRect(0, 0, 64, 64); });
    mk('bunAmber', 48, 48, (c) => { const g = c.createRadialGradient(24, 24, 0, 24, 24, 24); g.addColorStop(0, 'rgba(255,190,60,0.75)'); g.addColorStop(0.35, 'rgba(255,160,30,0.25)'); g.addColorStop(1, 'rgba(255,150,20,0)'); c.fillStyle = g; c.fillRect(0, 0, 48, 48); });
    // ---------- back layer: hall walls, ceiling, pipes, doors, rooms, signs. World x -40..1000, y -80..560 at 1.5x ----------
    const BX = -40, BY = -80, BW = 1040, BH = 640;
    mk('bunBack', BW * K, BH * K, (c) => {
      const r = natRng(88); c.setTransform(K, 0, 0, K, -BX * K, -BY * K);
      // concrete wall
      c.fillStyle = lin(c, 0, 20, 0, 520, [[0, '#6a6d6e'], [0.55, '#55585a'], [1, '#3d4042']]); c.fillRect(BX, BY, BW, BH);
      speck(c, r, BX, BY, BW, BH, 5200, 0.07);
      // formwork panel seams and tie holes
      c.strokeStyle = 'rgba(15,17,19,0.45)'; c.lineWidth = 1.6; for (let x = BX + 20; x < BX + BW; x += 120) { c.beginPath(); c.moveTo(x, 40); c.lineTo(x, 500); c.stroke(); }
      for (let y = 160; y < 500; y += 140) { c.beginPath(); c.moveTo(BX, y); c.lineTo(BX + BW, y); c.stroke(); }
      c.strokeStyle = 'rgba(255,255,255,0.07)'; for (let x = BX + 21.5; x < BX + BW; x += 120) { c.beginPath(); c.moveTo(x, 40); c.lineTo(x, 500); c.stroke(); }
      c.fillStyle = 'rgba(10,12,14,0.35)'; for (let x = BX + 50; x < BX + BW; x += 120) for (let y = 100; y < 500; y += 70) { c.beginPath(); c.arc(x, y, 2.2, 0, 6.2832); c.fill(); }
      // water stains, efflorescence and cracks
      for (let i = 0; i < 16; i++) { const x = BX + r() * BW, y = 60 + r() * 120, h = 40 + r() * 160; const g = lin(c, 0, y, 0, y + h, [[0, 'rgba(20,24,24,0.30)'], [1, 'rgba(20,24,24,0)']]); c.fillStyle = g; c.fillRect(x, y, 3 + r() * 9, h); }
      c.strokeStyle = 'rgba(15,16,18,0.55)'; c.lineWidth = 1.3; for (let i = 0; i < 9; i++) { let x = BX + 30 + r() * (BW - 60), y = 130 + r() * 250; c.beginPath(); c.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (r() - 0.5) * 12; y += 8 + r() * 10; c.lineTo(x, y); } c.stroke(); }
      // ---- ceiling slab with deep beams ----
      c.fillStyle = lin(c, 0, BY, 0, 52, [[0, '#26282a'], [1, '#3a3d3f']]); c.fillRect(BX, BY, BW, 132);
      for (let x = BX + 40; x < BX + BW; x += 190) { c.fillStyle = lin(c, 0, 20, 0, 58, [[0, '#4a4d4f'], [1, '#2f3234']]); c.fillRect(x, 20, 30, 38); c.strokeStyle = BK.out; c.lineWidth = 1.5; c.strokeRect(x, 20, 30, 38); }
      c.fillStyle = lin(c, 0, 40, 0, 60, [[0, '#55595b'], [1, '#34373a']]); c.fillRect(BX, 40, BW, 20); c.fillStyle = 'rgba(255,255,255,0.10)'; c.fillRect(BX, 40, BW, 2); c.fillStyle = 'rgba(0,0,0,0.4)'; c.fillRect(BX, 58, BW, 3);
      for (let x = BX + 10; x < BX + BW; x += 46) rivet(c, x, 50, '#6d7173');
      // ---- ventilation duct (galvanized, with joints, a grille and hangers) ----
      const duct = (x0, x1, y0, h) => { c.fillStyle = lin(c, 0, y0, 0, y0 + h, [[0, '#a9afb2'], [0.5, '#80878b'], [1, '#585e62']]); c.fillRect(x0, y0, x1 - x0, h); c.strokeStyle = BK.out; c.lineWidth = 2; c.strokeRect(x0, y0, x1 - x0, h);
        c.strokeStyle = 'rgba(25,28,30,0.55)'; c.lineWidth = 1.4; for (let x = x0 + 54; x < x1 - 20; x += 54) { c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y0 + h); c.stroke(); c.strokeStyle = 'rgba(255,255,255,0.18)'; c.beginPath(); c.moveTo(x + 2, y0 + 1); c.lineTo(x + 2, y0 + h - 1); c.stroke(); c.strokeStyle = 'rgba(25,28,30,0.55)'; }
        c.strokeStyle = '#2a2e31'; c.lineWidth = 2; for (let x = x0 + 30; x < x1 - 10; x += 150) { c.beginPath(); c.moveTo(x, y0); c.lineTo(x, 61); c.moveTo(x + 14, y0); c.lineTo(x + 14, 61); c.stroke(); } };
      duct(190, 770, 92, 28);
      c.fillStyle = '#23272a'; c.fillRect(440, 98, 80, 16); c.strokeStyle = '#8c9296'; c.lineWidth = 1.6; for (let x = 446; x < 520; x += 8) { c.beginPath(); c.moveTo(x, 99); c.lineTo(x + 4, 113); c.stroke(); } c.strokeStyle = BK.out; c.lineWidth = 2; c.strokeRect(440, 98, 80, 16);
      c.fillStyle = 'rgba(0,0,0,0.3)'; c.fillRect(190, 120, 580, 5);
      duct(-40, 130, 92, 28); duct(830, 1000, 92, 28);
      // ---- pipes: green water / dark steel, flanges, brackets, drips of rust ----
      const pipe = (y, d, col, x0, x1) => { c.fillStyle = lin(c, 0, y, 0, y + d, [[0, col[0]], [0.4, col[1]], [1, col[2]]]); c.fillRect(x0, y, x1 - x0, d); c.strokeStyle = BK.out; c.lineWidth = 1.6; c.strokeRect(x0, y, x1 - x0, d);
        for (let x = x0 + 70; x < x1 - 8; x += 160) { c.fillStyle = col[2]; c.fillRect(x, y - 2, 7, d + 4); c.strokeRect(x, y - 2, 7, d + 4); c.fillStyle = 'rgba(255,255,255,0.15)'; c.fillRect(x + 1, y - 1, 1.5, d + 2); }
        c.fillStyle = '#25282b'; for (let x = x0 + 30; x < x1 - 4; x += 160) c.fillRect(x, y + d, 5, 8 + (61 - y - d) * 0 ); };
      pipe(66, 10, BK.olive, BX, BX + BW); pipe(136, 14, ['#6a7077', '#474d53', '#2d3236'], BX, BX + BW); pipe(158, 7, ['#8a5f38', '#6a4526', '#42291a'], BX, BX + BW);
      c.fillStyle = 'rgba(120,60,25,0.35)'; for (let i = 0; i < 24; i++) { const x = BX + r() * BW; c.fillRect(x, 150 + r() * 6, 1.6, 4 + r() * 12); }
      // vertical pipes down both outer walls
      [[18, 7], [934, 7], [30, 11]].forEach(([x, d], i) => { c.fillStyle = lin(c, x, 0, x + d, 0, [[0, BK.steel[0]], [0.5, '#6a7279'], [1, BK.steel[2]]]); c.fillRect(x, 66, d, 434); c.strokeStyle = BK.out; c.lineWidth = 1.5; c.strokeRect(x, 66, d, 434); for (let y = 130; y < 480; y += 90) { c.fillStyle = BK.steel[2]; c.fillRect(x - 2, y, d + 4, 6); c.strokeRect(x - 2, y, d + 4, 6); } });
      // ---- electrical cable runs: black / dark red, sagging between clips ----
      const cable = (y, col, off) => { c.strokeStyle = col; c.lineWidth = 2.4; c.beginPath(); c.moveTo(BX, y); for (let x = BX; x < BX + BW; x += 92) { c.quadraticCurveTo(x + 46, y + 13 + ((x + off) % 3) * 2, x + 92, y); } c.stroke(); c.fillStyle = '#2b2e31'; for (let x = BX + 92; x < BX + BW; x += 92) c.fillRect(x - 2, y - 3, 4, 7); };
      cable(176, '#17191b', 0); cable(184, '#5a1d1b', 1); cable(192, '#202326', 2);
      // conduit down to the panels
      c.strokeStyle = '#2f3438'; c.lineWidth = 4; [[350, 192, 350, 440], [610, 192, 610, 440]].forEach(([a, b, d, e]) => { c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke(); });
      // ---- concrete support pillars (chamfered, hazard base, bolted base plate) ----
      const pillar = (x, w) => { c.fillStyle = lin(c, x, 0, x + w, 0, [[0, '#6d7071'], [0.35, '#8b8e8e'], [1, '#4a4d4f']]); c.fillRect(x, 58, w, 442); c.strokeStyle = BK.out; c.lineWidth = 2.4; c.strokeRect(x, 58, w, 442);
        c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(x + 4, 62, 3, 434); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x + w - 6, 62, 4, 434); speck(c, r, x, 60, w, 440, 160, 0.10);
        c.strokeStyle = 'rgba(15,17,19,0.5)'; c.lineWidth = 1.3; for (let y = 140; y < 480; y += 110) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + w, y); c.stroke(); }
        hazard(c, x, 446, w, 40, 9); c.strokeStyle = BK.out; c.lineWidth = 2; c.strokeRect(x, 446, w, 40);
        c.fillStyle = '#2c3135'; c.fillRect(x - 4, 486, w + 8, 14); c.strokeRect(x - 4, 486, w + 8, 14); rivet(c, x, 493); rivet(c, x + w, 493);
        c.fillStyle = '#34383b'; c.fillRect(x - 5, 58, w + 10, 12); c.strokeRect(x - 5, 58, w + 10, 12); };
      pillar(280, 34); pillar(646, 34);
      // ---- storage rooms under the walkways: dark recess, metal shelves, boxes, barrels, bare bulb ----
      const room = (x0) => {
        const x = x0, y = 408, w = 128, h = 92;
        c.fillStyle = '#0d0e0f'; c.fillRect(x - 6, y - 8, w + 12, h + 8); c.strokeStyle = BK.out; c.lineWidth = 2.4; c.strokeRect(x - 6, y - 8, w + 12, h + 8);   // concrete frame
        c.fillStyle = lin(c, 0, y, 0, y + h, [[0, '#2b2c2a'], [1, '#161716']]); c.fillRect(x, y, w, h);
        // shelves (olive-drab steel) with cartons
        c.fillStyle = BK.olive[1]; for (const sx of [x + 8, x + w - 12]) c.fillRect(sx, y + 4, 4, h - 4);
        for (const sy of [y + 28, y + 58, y + 88]) { c.fillStyle = BK.olive[0]; c.fillRect(x + 8, sy, w - 16, 3); c.fillStyle = 'rgba(0,0,0,0.5)'; c.fillRect(x + 8, sy + 3, w - 16, 2); }
        const boxes = [['#8a7442', '#6b5a32'], ['#59623f', '#454d30'], ['#7b6a45', '#5a4c2e'], ['#4d5447', '#3a4034']]; let bi = 0;
        for (const sy of [y + 28, y + 58]) for (let bx = x + 14; bx < x + w - 34; bx += 22 + r() * 6) { const bw = 14 + r() * 8, bh = 10 + r() * 12, [a, b] = boxes[(bi++) % 4]; c.fillStyle = a; c.fillRect(bx, sy - bh, bw, bh); c.fillStyle = b; c.fillRect(bx, sy - 3, bw, 3); c.strokeStyle = 'rgba(0,0,0,0.7)'; c.lineWidth = 1; c.strokeRect(bx, sy - bh, bw, bh); }
        c.fillStyle = '#556044'; c.beginPath(); c.roundRect ? c.roundRect(x + w - 36, y + 66, 18, 22, 3) : c.rect(x + w - 36, y + 66, 18, 22); c.fill(); c.strokeStyle = '#000'; c.lineWidth = 1; c.stroke(); c.fillStyle = '#d0b22a'; c.fillRect(x + w - 36, y + 74, 18, 3);
        // bare bulb with a restrained warm halo
        c.strokeStyle = '#111'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(x + w / 2, y - 8); c.lineTo(x + w / 2, y + 6); c.stroke(); c.fillStyle = '#ffe6a8'; c.beginPath(); c.arc(x + w / 2, y + 9, 3.2, 0, 6.2832); c.fill();
        const g = c.createRadialGradient(x + w / 2, y + 9, 1, x + w / 2, y + 9, 56); g.addColorStop(0, 'rgba(255,214,130,0.30)'); g.addColorStop(1, 'rgba(255,214,130,0)'); c.fillStyle = g; c.fillRect(x, y, w, h);
        hazard(c, x - 6, y - 14, w + 12, 6, 6); c.strokeRect(x - 6, y - 14, w + 12, 6);
        // stencilled room number plate
        c.fillStyle = '#c9c4b0'; c.fillRect(x + w / 2 - 30, y - 31, 60, 14); c.strokeStyle = BK.out; c.lineWidth = 1.5; c.strokeRect(x + w / 2 - 30, y - 31, 60, 14); c.fillStyle = '#2a2b2a'; c.font = 'bold 9px Arial'; c.textAlign = 'center'; c.fillText(x < 480 ? 'STORES B-1' : 'STORES B-2', x + w / 2, y - 21);
      };
      room(196); room(636);
      // ---- heavy steel doors: dock doors (left / right) and the central double blast door ----
      const door = (x, y, w, h, wheel) => {
        c.fillStyle = '#23262a'; c.fillRect(x - 7, y - 7, w + 14, h + 7); c.strokeStyle = BK.out; c.lineWidth = 2.4; c.strokeRect(x - 7, y - 7, w + 14, h + 7);
        c.fillStyle = lin(c, x, 0, x + w, 0, [[0, BK.olive[1]], [0.45, BK.olive[0]], [1, BK.olive[2]]]); c.fillRect(x, y, w, h); c.strokeRect(x, y, w, h);
        speck(c, r, x, y, w, h, 140, 0.12); c.strokeStyle = 'rgba(0,0,0,0.55)'; c.lineWidth = 1.5; c.strokeRect(x + 6, y + 8, w - 12, h - 16);
        c.strokeStyle = 'rgba(255,255,255,0.12)'; c.strokeRect(x + 7, y + 9, w - 12, h - 16);
        for (let i = 0; i < 5; i++) { rivet(c, x + 10, y + 16 + i * (h - 32) / 4); rivet(c, x + w - 10, y + 16 + i * (h - 32) / 4); }
        c.fillStyle = '#2a2d30'; c.fillRect(x - 9, y + h * 0.2, 9, 12); c.fillRect(x - 9, y + h * 0.7, 9, 12);   // hinges
        if (wheel) { const cx = x + w * 0.7, cy = y + h * 0.52; c.strokeStyle = '#1b1d1f'; c.lineWidth = 5; c.beginPath(); c.arc(cx, cy, 10, 0, 6.2832); c.stroke(); c.strokeStyle = '#7d858a'; c.lineWidth = 2.6; c.beginPath(); c.arc(cx, cy, 10, 0, 6.2832); c.stroke(); c.lineWidth = 2; for (let a = 0; a < 3; a++) { c.beginPath(); c.moveTo(cx - Math.cos(a * 1.0472) * 10, cy - Math.sin(a * 1.0472) * 10); c.lineTo(cx + Math.cos(a * 1.0472) * 10, cy + Math.sin(a * 1.0472) * 10); c.stroke(); } c.fillStyle = '#9aa1a6'; c.beginPath(); c.arc(cx, cy, 2.6, 0, 6.2832); c.fill(); }
        hazard(c, x - 7, y - 15, w + 14, 8, 6); c.strokeStyle = BK.out; c.lineWidth = 1.8; c.strokeRect(x - 7, y - 15, w + 14, 8);
      };
      door(26, 332, 62, 108, true); door(872, 332, 62, 108, true);
      // central double blast door (behind the barricade)
      c.fillStyle = '#1f2225'; c.fillRect(414, 316, 132, 140); c.strokeStyle = BK.out; c.lineWidth = 2.6; c.strokeRect(414, 316, 132, 140);
      for (const dx of [420, 482]) { c.fillStyle = lin(c, dx, 0, dx + 58, 0, [[0, BK.olive[1]], [0.5, BK.olive[0]], [1, BK.olive[2]]]); c.fillRect(dx, 322, 58, 134); c.strokeStyle = BK.out; c.lineWidth = 1.8; c.strokeRect(dx, 322, 58, 134); c.strokeStyle = 'rgba(0,0,0,0.5)'; c.strokeRect(dx + 5, 330, 48, 118); speck(c, r, dx, 322, 58, 134, 120, 0.12); for (let i = 0; i < 4; i++) { rivet(c, dx + 9, 336 + i * 34); rivet(c, dx + 49, 336 + i * 34); } }
      c.fillStyle = '#16181a'; c.fillRect(477, 322, 6, 134);
      c.fillStyle = '#7b8388'; c.fillRect(468, 384, 6, 20); c.fillRect(486, 384, 6, 20); c.strokeStyle = BK.out; c.lineWidth = 1; c.strokeRect(468, 384, 6, 20); c.strokeRect(486, 384, 6, 20);
      hazard(c, 414, 304, 132, 10, 7); c.strokeStyle = BK.out; c.lineWidth = 1.8; c.strokeRect(414, 304, 132, 10);
      // ---- wall signs: faded stencils, warning plates, exit ----
      const plate = (x, y, w, h, bg, fg, txt, fs, rot) => { c.save(); c.translate(x + w / 2, y + h / 2); c.rotate(rot || 0); c.fillStyle = bg; c.fillRect(-w / 2, -h / 2, w, h); c.strokeStyle = BK.out; c.lineWidth = 1.6; c.strokeRect(-w / 2, -h / 2, w, h); c.fillStyle = fg; c.font = 'bold ' + fs + 'px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'; txt.split('|').forEach((s, i, a) => c.fillText(s, 0, (i - (a.length - 1) / 2) * (fs + 1))); c.fillStyle = 'rgba(40,36,28,0.28)'; for (let i = 0; i < 10; i++) c.fillRect(-w / 2 + r() * w, -h / 2 + r() * h, 3 + r() * 6, 1 + r()); c.restore(); };
      plate(430, 270, 100, 26, '#c9c3a8', '#27292a', 'AUTHORIZED|PERSONNEL ONLY', 8.5);
      plate(20, 286, 76, 20, '#3d5a3e', '#d9e6d6', 'EXIT  ◀', 10); plate(864, 286, 76, 20, '#3d5a3e', '#d9e6d6', 'EXIT  ▶', 10);
      plate(110, 226, 56, 40, BK.yel, '#1c1d1e', 'CAUTION|LOW|HEADROOM', 7.5); plate(794, 226, 56, 40, BK.yel, '#1c1d1e', 'CAUTION|HIGH|VOLTAGE', 7.5);
      plate(348, 304, 28, 28, '#b6b19b', '#3a3b3a', 'NO|SMOKING', 6.5); plate(584, 304, 28, 28, '#b6b19b', '#3a3b3a', 'NO|NAKED|LIGHT', 5.5);
      c.fillStyle = 'rgba(200,198,180,0.30)'; c.font = 'bold 15px Arial'; c.fillText('B-4', 76, 322); c.fillText('B-4', 884, 322);
      // ---- equipment cabinets and an electrical panel on the back wall ----
      const cabinet = (x, y, w, h) => { c.fillStyle = lin(c, x, 0, x + w, 0, [[0, '#6b7377'], [0.5, '#8a9296'], [1, '#555c60']]); c.fillRect(x, y, w, h); c.strokeStyle = BK.out; c.lineWidth = 2; c.strokeRect(x, y, w, h); c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 1.2; c.strokeRect(x + 3, y + 4, w - 6, h - 8); c.beginPath(); c.moveTo(x + w / 2, y + 4); c.lineTo(x + w / 2, y + h - 4); c.stroke(); c.fillStyle = '#2a2d30'; c.fillRect(x + w / 2 - 4, y + h * 0.5, 2.5, 8); c.fillRect(x + w / 2 + 1.5, y + h * 0.5, 2.5, 8); for (let k = 0; k < 4; k++) { c.fillStyle = 'rgba(0,0,0,0.5)'; c.fillRect(x + 6, y + 10 + k * 3, w / 2 - 12, 1.2); } speck(c, r, x, y, w, h, 40, 0.1); };
      cabinet(334, 434, 38, 66); cabinet(588, 434, 38, 66);
      const panel = (x, y) => { c.fillStyle = '#4b5156'; c.fillRect(x, y, 40, 54); c.strokeStyle = BK.out; c.lineWidth = 2; c.strokeRect(x, y, 40, 54); c.fillStyle = '#1b1e20'; c.fillRect(x + 5, y + 6, 30, 30); for (let a = 0; a < 3; a++) for (let b2 = 0; b2 < 4; b2++) { c.fillStyle = (a + b2) % 3 ? '#8c9296' : '#b28a2a'; c.fillRect(x + 8 + b2 * 7, y + 9 + a * 9, 4, 6); } c.fillStyle = '#a02a22'; c.beginPath(); c.arc(x + 12, y + 45, 3, 0, 6.2832); c.fill(); c.fillStyle = '#6f7a46'; c.beginPath(); c.arc(x + 22, y + 45, 3, 0, 6.2832); c.fill(); hazard(c, x, y - 7, 40, 6, 5); };
      panel(342, 352); panel(578, 352);
      // ---- ceiling fluorescent fixtures (chain hung), warm white, one dead, and soft light falling on the wall ----
      [[130, 1], [340, 1], [480, 1], [620, 0], [830, 1]].forEach(([cx, on]) => {
        const w = 76; if (on) { const g = lin(c, 0, 70, 0, 300, [[0, 'rgba(255,238,200,0.20)'], [1, 'rgba(255,238,200,0)']]); c.fillStyle = g; c.beginPath(); c.moveTo(cx - w / 2, 70); c.lineTo(cx + w / 2, 70); c.lineTo(cx + w * 1.05, 300); c.lineTo(cx - w * 1.05, 300); c.closePath(); c.fill(); }
        c.strokeStyle = '#1b1d1f'; c.lineWidth = 1.4; for (const dx of [-26, 26]) { c.beginPath(); c.moveTo(cx + dx, 61); c.lineTo(cx + dx, 76); c.stroke(); }
        c.fillStyle = '#4a5055'; c.fillRect(cx - w / 2, 76, w, 8); c.strokeStyle = BK.out; c.lineWidth = 1.6; c.strokeRect(cx - w / 2, 76, w, 8);
        c.fillStyle = on ? '#fff3cf' : '#7d8077'; c.fillRect(cx - w / 2 + 4, 84, w - 8, 4); c.fillStyle = '#2b2f33'; c.fillRect(cx - w / 2, 88, 4, 3); c.fillRect(cx + w / 2 - 4, 88, 4, 3);
      });
      // ---- worn floor line of wall base, dirt and grime, heavy vignette so the arena stays readable but dim ----
      const vg = c.createRadialGradient(480, 290, 200, 480, 290, 620); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)'); c.fillStyle = vg; c.fillRect(BX, BY, BW, BH);
      c.fillStyle = lin(c, 0, BY, 0, 40, [[0, 'rgba(8,8,9,0.7)'], [1, 'rgba(8,8,9,0)']]); c.fillRect(BX, BY, BW, 120);
      c.fillStyle = 'rgba(30,26,20,0.16)'; c.fillRect(BX, 440, BW, 60);   // grime near the floor
    });
    // ---------- foreground sheet: floor slab, concrete stairs / docks, steel catwalks, slabs, barricade, crates, sandbags. World x -40..1000, y 200..660 at 1.5x ----------
    const FX = -40, FY = 200, FW = 1040, FH = 460;
    mk('bunFore', FW * K, FH * K, (c) => {
      const r = natRng(51); c.setTransform(K, 0, 0, K, -FX * K, -FY * K);
      const gnd = S2.find((s) => s[4] === 'ground' && s[2] >= 900), gy = gnd[1];
      // floor slab
      c.fillStyle = lin(c, 0, gy, 0, 660, [[0, '#55585a'], [0.08, '#484b4d'], [1, '#252729']]); c.fillRect(-60, gy, 1100, 700 - gy);
      speck(c, r, -40, gy, 1040, 160, 2600, 0.08);
      c.strokeStyle = 'rgba(10,11,12,0.6)'; c.lineWidth = 1.8; for (let x = -40 + 36; x < 1000; x += 150) { c.beginPath(); c.moveTo(x, gy + 3); c.lineTo(x - 24, 660); c.stroke(); }
      for (let i = 0; i < 6; i++) { const x = 60 + r() * 840, y = gy + 14 + r() * 24; const g = c.createRadialGradient(x, y, 1, x, y, 30 + r() * 20); g.addColorStop(0, 'rgba(10,10,10,0.35)'); g.addColorStop(1, 'rgba(10,10,10,0)'); c.fillStyle = g; c.beginPath(); c.ellipse(x, y, 46, 9, 0, 0, 6.2832); c.fill(); }
      c.fillStyle = '#8d9091'; c.fillRect(-60, gy, 1100, 3); c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(-60, gy, 1100, 1.2); c.fillStyle = BK.out; c.fillRect(-60, gy - 1.5, 1100, 3);
      // painted safety lane on the floor
      c.fillStyle = 'rgba(206,172,40,0.85)'; for (let x = 158; x < 800; x += 26) { if (x > 416 && x < 560) continue; c.fillRect(x, gy + 8, 14, 3); }
      // ---- concrete (docks, stairs, slab) ----
      const concrete = (l, t, w, h, o) => {
        const rr2 = l + w, b = t + h; c.save(); c.beginPath(); c.rect(l, t, w, h); c.clip();
        c.fillStyle = lin(c, 0, t, 0, b, [[0, BK.con[0]], [0.12, BK.con[1]], [1, BK.con[2]]]); c.fillRect(l, t, w, h); speck(c, r, l, t, w, h, Math.floor(w * h / 22), 0.1);
        c.strokeStyle = 'rgba(15,17,19,0.45)'; c.lineWidth = 1.3; if (h > 30) { for (let y = t + 30; y < b - 8; y += 30) { c.beginPath(); c.moveTo(l, y); c.lineTo(rr2, y); c.stroke(); } for (let x = l + 56; x < rr2 - 10; x += 56) { c.beginPath(); c.moveTo(x, t); c.lineTo(x, b); c.stroke(); } }
        c.fillStyle = 'rgba(12,14,16,0.4)'; if (h > 30) for (let x = l + 28; x < rr2 - 8; x += 56) for (let y = t + 15; y < b - 8; y += 30) { c.beginPath(); c.arc(x, y, 1.6, 0, 6.2832); c.fill(); }
        if (o.hz) hazard(c, l, t, w, Math.min(6, h), 6); if (o.hzSide) hazard(c, l, b - 8, w, 8, 7);
        c.fillStyle = 'rgba(255,255,255,0.22)'; c.fillRect(l, t + (o.hz ? 6 : 0), w, 1.6); c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(l, b - 4, w, 4);
        c.restore(); c.strokeStyle = BK.out; c.lineWidth = 3; c.strokeRect(l, t, w, h);
        if (o.rebar) { c.strokeStyle = '#7a5434'; c.lineWidth = 1.8; for (const dy of [4, 9, 14]) { c.beginPath(); c.moveTo(l, t + dy); c.lineTo(l - 5 - dy % 5, t + dy + 1); c.stroke(); } }
      };
      // ---- steel grating catwalk: thin steel deck, grating hatch, edge channel, cross-braces and hanger rods ----
      const catwalk = (l, t, w, h) => {
        const rr2 = l + w, b = t + h; c.fillStyle = lin(c, 0, t, 0, b, [[0, '#6a727a'], [0.25, BK.steel[0]], [1, BK.steel[2]]]); c.fillRect(l, t, w, h);
        c.save(); c.beginPath(); c.rect(l, t + 3, w, h - 8); c.clip(); c.strokeStyle = 'rgba(10,12,14,0.55)'; c.lineWidth = 1; for (let x = l - h; x < rr2 + h; x += 5) { c.beginPath(); c.moveTo(x, t + h - 4); c.lineTo(x + h - 6, t + 3); c.stroke(); } c.restore();
        c.fillStyle = 'rgba(255,255,255,0.28)'; c.fillRect(l, t, w, 1.8); c.fillStyle = '#20252a'; c.fillRect(l, b - 4, w, 4);
        for (let x = l + 12; x < rr2 - 6; x += 24) rivet(c, x, b - 2, '#7b838a');
        c.strokeStyle = BK.out; c.lineWidth = 3; c.strokeRect(l, t, w, h);
        hazard(c, l, t + 4, 7, h - 8, 4); hazard(c, rr2 - 7, t + 4, 7, h - 8, 4); c.strokeStyle = BK.out; c.lineWidth = 1.2; c.strokeRect(l, t + 4, 7, h - 8); c.strokeRect(rr2 - 7, t + 4, 7, h - 8);
        c.strokeStyle = 'rgba(25,28,31,0.7)'; c.lineWidth = 2; for (const hx of [l + w * 0.2, l + w * 0.8]) { c.beginPath(); c.moveTo(hx, b); c.lineTo(hx, 61 > b ? b : Math.max(61, b - 56)); c.stroke(); }
      };
      S2.forEach((s) => { const [l, t, w, h, kind, sty] = s; if (kind === 'ground' && w >= 900) return;
        if (kind === 'ground') concrete(l, t, w, h, { hz: true });
        else if (kind === 'plat') { if (sty === 'steel') catwalk(l, t, w, h); else concrete(l, t, w, h, { hzSide: sty === 'slab', rebar: sty === 'broken' }); } });
      // ---- central concrete barricade with a steel plate and stencilled number ----
      S2.filter((s) => s[4] === 'bunker').forEach(([l, t, w, h]) => { concrete(l, t, w, h, { hz: false }); c.fillStyle = lin(c, 0, t + 8, 0, t + h - 6, [[0, BK.steel[0]], [1, BK.steel[1]]]); c.fillRect(l + 10, t + 8, w - 20, h - 16); c.strokeStyle = BK.out; c.lineWidth = 1.6; c.strokeRect(l + 10, t + 8, w - 20, h - 16); for (const [rx, ry] of [[l + 15, t + 13], [l + w - 15, t + 13], [l + 15, t + h - 11], [l + w - 15, t + h - 11]]) rivet(c, rx, ry); hazard(c, l + 22, t + h - 17, w - 44, 7, 5); c.fillStyle = 'rgba(210,205,180,0.65)'; c.font = 'bold 11px Arial'; c.textAlign = 'center'; c.fillText('02', l + w / 2, t + 24); });
      // ---- wooden military crates (olive drab, stencil, steel corner brackets) and sandbag piles ----
      S2.filter((s) => s[4] === 'crate').forEach(([l, t, w, h, k, sty]) => {
        const rr2 = l + w, b = t + h;
        if (sty === 'bags') {
          c.save(); c.beginPath(); c.rect(l, t, w, h); c.clip(); c.fillStyle = '#5e5233'; c.fillRect(l, t, w, h);
          const bw = 22, bh = h / 2; for (let row = 0; row < 2; row++) for (let x = l - (row ? 11 : 0); x < rr2; x += bw) { c.fillStyle = (Math.floor(x / bw) + row) % 2 ? '#9c8a5c' : '#8c7b4f'; c.beginPath(); c.ellipse(x + bw / 2, t + row * bh + bh / 2 + 0.5, bw / 2 + 0.6, bh / 2 + 0.6, 0, 0, 6.2832); c.fill(); c.strokeStyle = 'rgba(30,22,10,0.8)'; c.lineWidth = 1.2; c.stroke(); c.strokeStyle = 'rgba(40,30,12,0.45)'; c.beginPath(); c.moveTo(x + 4, t + row * bh + bh / 2); c.lineTo(x + bw - 4, t + row * bh + bh / 2); c.stroke(); c.fillStyle = 'rgba(255,240,190,0.22)'; c.beginPath(); c.ellipse(x + bw / 2 - 2, t + row * bh + 3.5, 6, 1.6, 0, 0, 6.2832); c.fill(); }
          c.restore(); c.strokeStyle = BK.out; c.lineWidth = 2.6; c.strokeRect(l, t, w, h); return;
        }
        c.fillStyle = lin(c, 0, t, 0, b, [[0, BK.olive[0]], [1, BK.olive[2]]]); c.fillRect(l, t, w, h); speck(c, r, l, t, w, h, 40, 0.12);
        c.strokeStyle = 'rgba(15,20,10,0.65)'; c.lineWidth = 1.3; for (let k2 = 1; k2 < 4; k2++) { c.beginPath(); c.moveTo(l, t + k2 * h / 4); c.lineTo(rr2, t + k2 * h / 4); c.stroke(); }
        c.strokeStyle = BK.olive[2]; c.lineWidth = 3; c.strokeRect(l + 2.5, t + 2.5, w - 5, h - 5);
        c.fillStyle = '#34392a'; for (const [bx, by] of [[l, t], [rr2 - 9, t], [l, b - 9], [rr2 - 9, b - 9]]) { c.fillRect(bx, by, 9, 9); }
        c.fillStyle = 'rgba(225,222,196,0.78)'; c.font = 'bold 8px Arial'; c.textAlign = 'center'; c.fillText(sty === 'ammo' ? 'AMMO' : 'STORES', l + w / 2, t + h / 2 + 3); c.fillRect(l + 6, t + h / 2 + 7, w - 12, 2);
        c.fillStyle = 'rgba(255,255,255,0.16)'; c.fillRect(l, t, w, 3); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(l, b - 4, w, 4); c.strokeStyle = BK.out; c.lineWidth = 2.6; c.strokeRect(l, t, w, h);
      });
    });
    // soft darkening so the floor edge blends into the pit under the arena
    mk('bunFade', 4, 128, (c) => { c.fillStyle = lin(c, 0, 0, 0, 128, [[0, 'rgba(14,15,16,0)'], [1, 'rgba(14,15,16,1)']]); c.fillRect(0, 0, 4, 128); });
  }
  function drawBunkerBackground(sc) {
    bunkerTextures(sc);
    sc.add.tileSprite(-1100, -700, 3200, 1900, 'bunTile').setOrigin(0, 0).setTint(0x4c4e50).setDepth(-10);
    sc.add.image(-40, -80, 'bunBack').setOrigin(0, 0).setScale(1 / 1.5).setDepth(-9);
    [[-1024, 0], [W, 0]].forEach(([x]) => { sc.add.tileSprite(x, -700, 1024, 1900, 'bunTile').setOrigin(0, 0).setTint(0x606366).setDepth(1.05); });
    sc.add.rectangle(-1100, 648, 3200, 900, 0x0e0f10).setOrigin(0, 0).setDepth(0.6);
    [-3, W].forEach((x) => sc.add.rectangle(x, -700, 3, 1900, 0x101213).setOrigin(0, 0).setDepth(1.2));
  }

  // =====================  FROZEN OUTPOST artwork  =====================
  // Same method as the other maps: painted once into cached canvas textures (nothing is generated per frame). The SAME MAPS.frozen.solids list drives
  // collision, bullets, robot navigation and the painted snow / ice / wood, so what you see is what you stand on. Everything else (pines, igloo,
  // snowman, cabin, icicles, mist, snowfall, falling ice) is decoration behind the fighters and has no physics.
  const FZ = { out: 'rgba(38,60,88,0.55)', ice: ['#dcf2fb', '#9ccbe6', '#5f9cc4'], rock: ['#9ca8b4', '#707c89', '#47525f'], wood: ['#aa7040', '#7b4b27', '#4c2e17'] };
  const FZ_ICE = [[56, 58], [128, 40], [214, 66], [318, 46], [404, 60], [480, 42], [556, 60], [642, 46], [746, 66], [832, 40], [904, 58]];   // overhead icicles: [x, tip y] (also where falling ice breaks off)
  function fzIcicle(c, x, y0, w, len, tilt) {
    const g = c.createLinearGradient(x - w / 2, 0, x + w / 2, 0); g.addColorStop(0, '#f4fcff'); g.addColorStop(0.5, '#b9e0f3'); g.addColorStop(1, '#79b1d2');
    c.beginPath(); c.moveTo(x - w / 2, y0); c.quadraticCurveTo(x - w * 0.28, y0 + len * 0.62, x + tilt, y0 + len); c.quadraticCurveTo(x + w * 0.28, y0 + len * 0.62, x + w / 2, y0); c.closePath();
    c.fillStyle = g; c.fill(); c.strokeStyle = 'rgba(48,86,120,0.5)'; c.lineWidth = 0.8; c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 0.9; c.beginPath(); c.moveTo(x - w * 0.14, y0 + 1.5); c.lineTo(x - w * 0.06 + tilt * 0.3, y0 + len * 0.55); c.stroke();
  }
  function fzCrystals(c, x, by, s) {
    [[-9, 16, 6, -0.12], [0, 26, 8, 0.02], [9, 18, 6, 0.14], [-3, 11, 5, -0.3]].forEach(([dx, h, w, t]) => {
      const bx = x + dx * s, hh = h * s, ww = w * s, tx = bx + t * hh;
      const g = c.createLinearGradient(bx - ww / 2, 0, bx + ww / 2, 0); g.addColorStop(0, '#e9f9ff'); g.addColorStop(0.55, '#a9d8f0'); g.addColorStop(1, '#5fa0c8');
      c.beginPath(); c.moveTo(bx - ww / 2, by); c.lineTo(bx - ww / 2 + t * hh * 0.5, by - hh * 0.8); c.lineTo(tx, by - hh); c.lineTo(bx + ww / 2 + t * hh * 0.5, by - hh * 0.8); c.lineTo(bx + ww / 2, by); c.closePath();
      c.fillStyle = g; c.fill(); c.strokeStyle = 'rgba(48,86,120,0.55)'; c.lineWidth = 0.8; c.stroke();
      c.strokeStyle = 'rgba(255,255,255,0.8)'; c.beginPath(); c.moveTo(bx - ww * 0.2, by - 2); c.lineTo(bx - ww * 0.1 + t * hh * 0.4, by - hh * 0.75); c.stroke();
    });
  }
  function frozenTextures(sc) {
    const tm = sc.textures; if (tm.exists('frzFore')) return;
    const mk = (key, w, h, fn) => { const t = tm.createCanvas(key, w, h), c = t.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round'; fn(c); t.refresh(); return t; };
    const lin = (c, x0, y0, x1, y1, st) => { const g = c.createLinearGradient(x0, y0, x1, y1); st.forEach(([o, col]) => g.addColorStop(o, col)); return g; };
    const rr = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath(); };
    const S2 = MAPS.frozen.solids;
    // ---- sky, glow, clouds ----
    mk('frzSky', 4, 1100, (c) => { c.fillStyle = lin(c, 0, 0, 0, 1100, [[0, '#4d7dad'], [0.3, '#8db5d7'], [0.5, '#c0daec'], [0.72, '#e6f0f7'], [1, '#f7fbfd']]); c.fillRect(0, 0, 4, 1100); });
    mk('frzSun', 600, 600, (c) => { const g = c.createRadialGradient(300, 300, 4, 300, 300, 300); g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.12, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 600, 600); });
    mk('frzClouds', 1200, 220, (c) => {
      const r = natRng(31); for (let i = 0; i < 16; i++) { const x = r() * 1200, y = 30 + r() * 150, w = 120 + r() * 220; for (let k = 0; k < 5; k++) { const g = c.createRadialGradient(x + (k - 2) * w * 0.18, y + (r() - 0.5) * 10, 2, x + (k - 2) * w * 0.18, y, w * 0.28); g.addColorStop(0, 'rgba(255,255,255,0.38)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.save(); c.translate(0, y); c.scale(1, 0.34); c.translate(0, -y); c.fillStyle = g; c.fillRect(x - w, y - w, w * 2.2, w * 2); c.restore(); } }
    });
    // ---- snowy mountains (world x -480..1440, y 60..480) ----
    mk('frzMount', 1920, 420, (c) => {
      c.setTransform(1, 0, 0, 1, 480, -60);
      const r = natRng(404);
      const range = (peakMin, peakMax, valY, step, c0, c1, snowDepth, shade) => {
        const pts = []; let x = -500;
        while (x < 1460) { const px = x + step * (0.45 + r() * 0.3), py = peakMin + r() * (peakMax - peakMin); pts.push({ x: px, y: py }); x += step * (0.9 + r() * 0.4); }
        const path = new Path2D(); path.moveTo(-500, 490); path.lineTo(-500, valY);
        let prevX = -500, prevY = valY;
        pts.forEach((p) => { const vx = (prevX + p.x) / 2; path.lineTo(vx - 10, valY + r() * 14); path.lineTo(prevX + (p.x - prevX) * 0.45, (prevY + p.y) / 2 + 10 + r() * 14); path.lineTo(p.x, p.y); prevX = p.x; prevY = valY; });
        path.lineTo(1460, valY); path.lineTo(1460, 490); path.closePath();
        c.fillStyle = lin(c, 0, peakMin, 0, valY + 40, [[0, c0], [1, c1]]); c.fill(path);
        c.save(); c.clip(path);
        pts.forEach((p) => {
          const sy = p.y + snowDepth * (0.8 + r() * 0.5), j = [];
          for (let k = -5; k <= 5; k++) j.push([p.x + k * 22, sy + (k % 2 ? 10 : -8) + r() * 12 - Math.abs(k) * 3]);
          c.beginPath(); c.moveTo(p.x - 130, p.y - 40); j.forEach(([jx, jy]) => c.lineTo(jx, jy)); c.lineTo(p.x + 130, p.y - 40); c.closePath(); c.fillStyle = '#f5fafd'; c.fill();
          c.fillStyle = shade; c.beginPath(); c.moveTo(p.x, p.y - 2); c.lineTo(p.x + 120, valY + 30); c.lineTo(p.x + 12, valY + 30); c.lineTo(p.x + 4, sy); c.closePath(); c.fill();
          c.strokeStyle = 'rgba(95,125,160,0.28)'; c.lineWidth = 1.3; for (let k = 0; k < 3; k++) { c.beginPath(); c.moveTo(p.x + 4 + k * 5, p.y + 8); c.lineTo(p.x + 30 + k * 26, p.y + 50 + k * 10 + r() * 20); c.stroke(); }
        });
        c.restore();
      };
      range(130, 205, 330, 150, '#cbdcec', '#a3bbd2', 52, 'rgba(111,142,178,0.30)');
      range(205, 262, 392, 120, '#a6bdd4', '#7f9bb9', 40, 'rgba(76,104,140,0.34)');
      c.fillStyle = lin(c, 0, 400, 0, 480, [[0, 'rgba(224,236,246,0)'], [1, 'rgba(226,238,247,1)']]); c.fillRect(-500, 400, 2000, 90);   // snowy foothills melt into the haze
    });
    // ---- icy cliffs on the left / right of the arena ----
    mk('frzCliff', 256, 256, (c) => {
      const r = natRng(88); c.fillStyle = lin(c, 0, 0, 0, 256, [[0, '#6d819a'], [1, '#475871']]); c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 12; i++) { const y = i * 22 + r() * 10; c.strokeStyle = i % 2 ? 'rgba(25,40,62,0.30)' : 'rgba(210,230,248,0.22)'; c.lineWidth = 2.2; c.beginPath(); c.moveTo(0, y); for (let x = 0; x <= 256; x += 32) c.lineTo(x, y + (r() - 0.5) * 8); c.stroke(); }
      for (let i = 0; i < 9; i++) { const x = r() * 256, y = r() * 256, w = 24 + r() * 36; c.fillStyle = 'rgba(240,248,255,0.85)'; c.beginPath(); c.ellipse(x, y, w, 5 + r() * 4, 0, 0, 6.2832); c.fill(); c.ellipse(x - 256, y, w, 6, 0, 0, 6.2832); c.fill(); c.beginPath(); c.ellipse(x + 256, y, w, 6, 0, 0, 6.2832); c.fill(); }
      for (let i = 0; i < 5; i++) { const x = r() * 256; c.strokeStyle = 'rgba(190,232,252,0.55)'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, 0); c.lineTo(x + (r() - 0.5) * 30, 90 + r() * 80); c.lineTo(x + (r() - 0.5) * 40, 256); c.stroke(); }
    });
    // ---- tiny sprites: flake, snow puff, falling ice shard, ground mist ----
    mk('frzFlake', 8, 8, (c) => { const g = c.createRadialGradient(4, 4, 0, 4, 4, 4); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.8)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 8, 8); });
    mk('frzPuff', 8, 8, (c) => { const g = c.createRadialGradient(4, 4, 0, 4, 4, 4); g.addColorStop(0, 'rgba(250,253,255,1)'); g.addColorStop(1, 'rgba(235,245,252,0)'); c.fillStyle = g; c.fillRect(0, 0, 8, 8); });
    mk('frzShard', 12, 22, (c) => {
      const g = c.createLinearGradient(0, 0, 12, 0); g.addColorStop(0, '#f2fbff'); g.addColorStop(0.5, '#b4def3'); g.addColorStop(1, '#6faad0');
      c.beginPath(); c.moveTo(2, 1); c.lineTo(10, 2); c.lineTo(8, 11); c.lineTo(6, 21); c.lineTo(4, 10); c.closePath(); c.fillStyle = g; c.fill(); c.strokeStyle = 'rgba(48,86,120,0.55)'; c.lineWidth = 0.8; c.stroke();
      c.strokeStyle = 'rgba(255,255,255,0.9)'; c.beginPath(); c.moveTo(4, 3); c.lineTo(5.5, 12); c.stroke();
    });
    mk('frzMist', 256, 64, (c) => { c.translate(128, 32); c.scale(1, 0.25); const g = c.createRadialGradient(0, 0, 0, 0, 0, 128); g.addColorStop(0, 'rgba(238,247,253,0.65)'); g.addColorStop(1, 'rgba(238,247,253,0)'); c.fillStyle = g; c.fillRect(-128, -128, 256, 256); });
    // ---- overhead ice cornice with big icicles (world x -40..1000, y 0..90), shown at depth just behind the fighters ----
    const K1 = 1.25;
    mk('frzTop', 1040 * K1, 90 * K1, (c) => {
      c.setTransform(K1, 0, 0, K1, 40 * K1, 0); const r = natRng(5);
      c.beginPath(); c.moveTo(-40, 0); c.lineTo(-40, 14); for (let x = -40; x <= 1000; x += 26) c.quadraticCurveTo(x + 13, 14 + 10 + r() * 12, x + 26, 12 + r() * 8); c.lineTo(1000, 0); c.closePath();
      c.fillStyle = lin(c, 0, 0, 0, 30, [[0, '#8fb2d2'], [0.55, '#bddaf0'], [1, '#e9f5fc']]); c.fill(); c.strokeStyle = 'rgba(48,86,120,0.4)'; c.lineWidth = 1; c.stroke();
      c.fillStyle = 'rgba(255,255,255,0.55)'; for (let x = -30; x < 1000; x += 38) { c.beginPath(); c.ellipse(x + r() * 12, 6, 14 + r() * 8, 3, 0, 0, 6.2832); c.fill(); }
      FZ_ICE.forEach(([x, tip], i) => fzIcicle(c, x, 16, 9 + (i % 3) * 3, tip - 14, (i % 2 ? 1 : -1) * 1.2));
      for (let x = -30; x < 1000; x += 17 + ((x * 7) % 9)) fzIcicle(c, x, 16, 4 + r() * 3, 9 + r() * 17, 0);
    });
    // ---- the distant world: pines at several depths, outpost cabin, igloo, snowman, ice, rocks (world x -40..1000, y 150..540, painted at 1.25x) ----
    mk('frzBack', 1040 * K1, 390 * K1, (c) => {
      c.setTransform(K1, 0, 0, K1, 40 * K1, -150 * K1); const r = natRng(2026);
      const haze = (a) => { c.save(); c.globalCompositeOperation = 'source-atop'; c.fillStyle = 'rgba(226,238,248,' + a + ')'; c.fillRect(-40, 150, 1040, 390); c.restore(); };
      const ell = (x, y, rx, ry, f) => { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, 6.2832); c.fillStyle = f; c.fill(); };
      const pine = (x, base, h, w, mid, dark, snowA, line) => {
        c.fillStyle = '#5a3f2a'; c.fillRect(x - w * 0.05, base - h * 0.16, w * 0.1, h * 0.16); const n = 5;
        for (let i = 0; i < n; i++) {
          const yb = base - h * 0.1 - i * (h * 0.78 / n), yt = yb - h * 0.34, hw = w / 2 * (1 - i / n * 0.78);
          c.beginPath(); c.moveTo(x, yt); c.lineTo(x + hw, yb); c.quadraticCurveTo(x, yb - hw * 0.2, x - hw, yb); c.closePath(); c.fillStyle = mid; c.fill();
          c.beginPath(); c.moveTo(x, yt); c.lineTo(x + hw, yb); c.quadraticCurveTo(x + hw * 0.4, yb - hw * 0.14, x, yb - hw * 0.1); c.closePath(); c.fillStyle = dark; c.globalAlpha = 0.65; c.fill(); c.globalAlpha = 1;
          if (line) { c.strokeStyle = 'rgba(30,50,70,0.5)'; c.lineWidth = 0.9; c.beginPath(); c.moveTo(x - hw, yb); c.lineTo(x, yt); c.lineTo(x + hw, yb); c.stroke(); }
          const hh = yb - yt; c.beginPath(); c.moveTo(x, yt); c.lineTo(x + hw * 0.56, yt + hh * 0.56); c.lineTo(x + hw * 0.32, yt + hh * 0.5); c.lineTo(x + hw * 0.12, yt + hh * 0.64); c.lineTo(x - hw * 0.14, yt + hh * 0.5); c.lineTo(x - hw * 0.4, yt + hh * 0.62); c.lineTo(x - hw * 0.56, yt + hh * 0.56); c.closePath(); c.fillStyle = 'rgba(247,251,254,' + snowA + ')'; c.fill();
        }
      };
      // far, pale pines + rolling snow banks
      ell(120, 520, 300, 62, '#e6f0f8'); ell(520, 528, 360, 58, '#e9f2f9'); ell(900, 520, 280, 60, '#e3eef7');
      for (let x = -30; x < 1000; x += 22 + r() * 12) pine(x, 462 + r() * 14, 40 + r() * 26, 20 + r() * 8, '#a8bfd3', '#8ba5bd', 0.85, false);
      haze(0.40);
      // distant frozen outpost: cabin, radio mast and flag (hazy), icicles on its eaves
      const cab = (cx, by) => {
        c.fillStyle = 'rgba(120,150,180,0.30)'; ell(cx, by + 1, 92, 7, 'rgba(120,150,180,0.30)');
        c.fillStyle = lin(c, 0, by - 78, 0, by, [[0, '#8f8a86'], [1, '#6d655f']]); c.fillRect(cx - 56, by - 78, 112, 78);
        c.strokeStyle = 'rgba(40,30,25,0.35)'; c.lineWidth = 1; for (let y = by - 70; y < by; y += 9) { c.beginPath(); c.moveTo(cx - 56, y); c.lineTo(cx + 56, y); c.stroke(); }
        c.fillStyle = '#4b3f38'; c.fillRect(cx - 9, by - 38, 18, 38); c.fillStyle = '#e4c27c'; c.globalAlpha = 0.85; c.fillRect(cx + 26, by - 56, 18, 14); c.fillRect(cx - 44, by - 56, 14, 14); c.globalAlpha = 1;
        c.strokeStyle = '#3b312b'; c.lineWidth = 1.2; c.strokeRect(cx + 26, by - 56, 18, 14); c.strokeRect(cx - 44, by - 56, 14, 14);
        c.fillStyle = '#5b4a40'; c.fillRect(cx + 30, by - 118, 12, 30);                                                   // chimney
        c.beginPath(); c.moveTo(cx - 70, by - 74); c.lineTo(cx, by - 124); c.lineTo(cx + 70, by - 74); c.lineTo(cx + 64, by - 68); c.lineTo(cx - 64, by - 68); c.closePath(); c.fillStyle = '#6a5a50'; c.fill();
        c.beginPath(); c.moveTo(cx - 74, by - 72); c.lineTo(cx, by - 130); c.lineTo(cx + 74, by - 72); for (let k = 0; k <= 12; k++) c.lineTo(cx + 74 - k * 12.3, by - 72 + 4 + (k % 2) * 4 + r() * 2); c.closePath(); c.fillStyle = '#f7fbfe'; c.fill(); c.strokeStyle = 'rgba(70,100,135,0.45)'; c.lineWidth = 1; c.stroke();
        for (let k = 0; k < 9; k++) fzIcicle(c, cx - 66 + k * 16.5, by - 68, 4, 7 + (k * 5 % 9), 0);
        ell(cx + 36, by - 124, 9, 6, 'rgba(240,246,252,0.55)'); ell(cx + 44, by - 136, 11, 7, 'rgba(240,246,252,0.4)'); ell(cx + 54, by - 150, 13, 8, 'rgba(240,246,252,0.28)');   // chimney smoke
        const mx = cx + 98; c.strokeStyle = '#5a5550'; c.lineWidth = 2; c.beginPath(); c.moveTo(mx, by); c.lineTo(mx, by - 112); c.stroke(); c.lineWidth = 1.2; c.beginPath(); c.moveTo(mx - 10, by - 96); c.lineTo(mx + 10, by - 96); c.moveTo(mx - 7, by - 84); c.lineTo(mx + 7, by - 84); c.moveTo(mx - 14, by); c.lineTo(mx, by - 60); c.lineTo(mx + 14, by); c.stroke();
        c.fillStyle = '#b05a4c'; c.beginPath(); c.moveTo(mx, by - 112); c.lineTo(mx + 20, by - 107); c.lineTo(mx, by - 100); c.closePath(); c.fill();
      };
      cab(480, 474); haze(0.30);
      // mid pines (frosty green) - kept clear of the igloo and the snowman
      [-8, 40, 92, 330, 372, 596, 640, 842, 892, 940, 992].forEach((x, i) => pine(x, 478 + (i % 3) * 4, 96 + (i * 17 % 30), 52 + (i * 7 % 12), '#4d706b', '#2f4c4d', 0.95, true));
      haze(0.14);
      // ice crystals and frozen rocks along the snow line
      const lump = (x, by, w, h) => { c.beginPath(); c.moveTo(x - w / 2, by); c.quadraticCurveTo(x - w * 0.45, by - h, x - w * 0.1, by - h * 0.95); c.quadraticCurveTo(x + w * 0.3, by - h * 1.1, x + w / 2, by); c.closePath(); c.fillStyle = lin(c, 0, by - h, 0, by, [[0, '#a9b4bf'], [1, '#69757f']]); c.fill(); c.strokeStyle = FZ.out; c.lineWidth = 1; c.stroke(); c.beginPath(); c.moveTo(x - w * 0.42, by - h * 0.55); c.quadraticCurveTo(x - w * 0.1, by - h * 1.25, x + w * 0.3, by - h * 0.72); c.quadraticCurveTo(x + w * 0.1, by - h * 0.62, x - w * 0.2, by - h * 0.6); c.closePath(); c.fillStyle = '#f5fafd'; c.fill(); };
      fzCrystals(c, 328, 498, 1); fzCrystals(c, 632, 498, 1.1); fzCrystals(c, 18, 496, 0.8); fzCrystals(c, 944, 496, 0.8);
      lump(300, 499, 34, 15); lump(660, 499, 38, 16); lump(405, 499, 22, 10); lump(560, 499, 22, 10);
      // igloo (left side): snow-block dome, entrance tunnel, snow drift
      const igloo = (cx, by, R) => {
        const ry = R * 0.8; ell(cx + R * 0.1, by + 1, R * 1.22, R * 0.14, 'rgba(100,130,165,0.30)');
        c.beginPath(); c.ellipse(cx, by, R, ry, 0, Math.PI, 0); c.closePath(); c.fillStyle = lin(c, cx - R, by - ry, cx + R, by, [[0, '#ffffff'], [0.55, '#e0ecf6'], [1, '#aac3da']]); c.fill();
        c.save(); c.beginPath(); c.ellipse(cx, by, R, ry, 0, Math.PI, 0); c.closePath(); c.clip();
        c.strokeStyle = 'rgba(105,138,175,0.55)'; c.lineWidth = 1;
        for (let k = 1; k <= 5; k++) { const y = by - k * ry / 5.6; c.beginPath(); c.moveTo(cx - R, y); c.quadraticCurveTo(cx, y + 4, cx + R, y); c.stroke(); const bw = R * 0.34 * (1 - k * 0.1); for (let x = cx - R + ((k % 2) ? bw / 2 : 0); x < cx + R; x += bw) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + (x - cx) * 0.02, y + ry / 5.6); c.stroke(); } }
        c.fillStyle = 'rgba(90,120,160,0.22)'; c.beginPath(); c.ellipse(cx + R * 0.55, by - ry * 0.1, R * 0.5, ry * 0.9, 0, 0, 6.2832); c.fill(); c.restore();
        c.beginPath(); c.ellipse(cx, by, R, ry, 0, Math.PI, 0); c.closePath(); c.strokeStyle = FZ.out; c.lineWidth = 1.2; c.stroke();
        ell(cx - R * 0.35, by - ry * 0.78, R * 0.2, ry * 0.06, 'rgba(255,255,255,0.8)');
        const tw = R * 0.36, th = R * 0.4;                                                                           // entrance tunnel
        c.beginPath(); c.moveTo(cx - tw, by); c.quadraticCurveTo(cx - tw, by - th * 1.1, cx, by - th * 1.1); c.quadraticCurveTo(cx + tw, by - th * 1.1, cx + tw, by); c.closePath(); c.fillStyle = lin(c, cx - tw, 0, cx + tw, 0, [[0, '#f5fafd'], [1, '#bcd2e5']]); c.fill(); c.strokeStyle = FZ.out; c.stroke();
        c.beginPath(); c.moveTo(cx - tw * 0.58, by); c.quadraticCurveTo(cx - tw * 0.58, by - th * 0.8, cx, by - th * 0.8); c.quadraticCurveTo(cx + tw * 0.58, by - th * 0.8, cx + tw * 0.58, by); c.closePath(); c.fillStyle = '#2b3d55'; c.fill();
        c.fillStyle = '#d9a95a'; c.globalAlpha = 0.5; c.beginPath(); c.ellipse(cx, by - 2, tw * 0.3, th * 0.2, 0, 0, 6.2832); c.fill(); c.globalAlpha = 1;   // faint lamp-light inside
        c.strokeStyle = 'rgba(105,138,175,0.55)'; for (let k = 1; k < 3; k++) { c.beginPath(); c.moveTo(cx - tw, by - k * th * 0.34); c.quadraticCurveTo(cx, by - k * th * 0.34 + 2, cx + tw, by - k * th * 0.34); c.stroke(); }
        ell(cx - R * 0.78, by - 1, R * 0.34, R * 0.07, '#f9fcfe'); ell(cx + R * 0.76, by - 1, R * 0.32, R * 0.07, '#f9fcfe');
        for (let k = 0; k < 6; k++) fzIcicle(c, cx - tw + k * tw / 2.6 + 2, by - th * 1.0 + Math.abs(k - 2.5) * 5 - 6, 3, 5, 0);   // little icicles over the doorway
      };
      igloo(195, 494, 70);
      // snowman (right side): three balls, top hat, scarf, carrot nose, coal eyes + buttons, branch arms
      const snowman = (x, by, s) => {
        c.save(); c.translate(x, by); c.scale(s, s);
        ell(2, 1, 22, 4, 'rgba(100,130,165,0.30)');
        const ball = (bx, by2, br) => { const g = c.createRadialGradient(bx - br * 0.35, by2 - br * 0.4, br * 0.1, bx, by2, br); g.addColorStop(0, '#ffffff'); g.addColorStop(0.65, '#e4eef7'); g.addColorStop(1, '#a9c2d9'); c.beginPath(); c.arc(bx, by2, br, 0, 6.2832); c.fillStyle = g; c.fill(); c.strokeStyle = FZ.out; c.lineWidth = 1; c.stroke(); };
        c.strokeStyle = '#6a4a2c'; c.lineWidth = 2.2; c.beginPath(); c.moveTo(-8, -33); c.lineTo(-27, -44); c.moveTo(-20, -40); c.lineTo(-25, -50); c.moveTo(-22, -41.5); c.lineTo(-30, -39); c.moveTo(8, -33); c.lineTo(27, -41); c.moveTo(20, -38); c.lineTo(26, -47); c.moveTo(23, -39.5); c.lineTo(31, -37); c.stroke();   // branch arms
        ball(0, -14, 14); ball(0, -33, 10.5); ball(0, -50, 7.6);
        c.fillStyle = '#2a2f38'; [-26, -32, -38].forEach((y) => { c.beginPath(); c.arc(0, y, 1.2, 0, 6.2832); c.fill(); });                     // coal buttons
        c.fillStyle = '#2a2f38'; c.beginPath(); c.arc(-2.8, -52, 1, 0, 6.2832); c.arc(2.8, -52, 1, 0, 6.2832); c.fill(); for (let k = -2; k <= 2; k++) { c.beginPath(); c.arc(k * 1.7, -47.3 + Math.abs(k) * 0.5, 0.55, 0, 6.2832); c.fill(); }   // eyes + smile
        c.beginPath(); c.moveTo(0, -50); c.lineTo(8.5, -48.8); c.lineTo(0, -48); c.closePath(); c.fillStyle = '#e9812c'; c.fill();                           // carrot nose
        c.fillStyle = '#b2403c'; c.beginPath(); c.moveTo(-8.4, -41.5); c.quadraticCurveTo(0, -37.8, 8.4, -41.5); c.lineTo(8.8, -44.6); c.quadraticCurveTo(0, -41, -8.8, -44.6); c.closePath(); c.fill(); c.strokeStyle = FZ.out; c.lineWidth = 0.8; c.stroke();   // scarf
        c.beginPath(); c.moveTo(4, -41); c.lineTo(10, -33); c.lineTo(13, -34.5); c.lineTo(8.6, -43); c.closePath(); c.fillStyle = '#c24d47'; c.fill(); c.stroke();
        c.fillStyle = '#d9d2c4'; c.fillRect(6.6, -37.5, 5, 1.2);
        c.fillStyle = '#2b2f3a'; c.fillRect(-9.5, -57.5, 19, 2.6); c.fillRect(-5.8, -70, 11.6, 13); c.fillStyle = '#b2403c'; c.fillRect(-5.8, -62, 11.6, 3); c.strokeStyle = FZ.out; c.lineWidth = 0.8; c.strokeRect(-5.8, -70, 11.6, 13);   // top hat
        c.fillStyle = 'rgba(255,255,255,0.9)'; c.beginPath(); c.ellipse(0, -70.4, 5.4, 1.2, 0, 0, 6.2832); c.fill();
        c.restore();
      };
      snowman(745, 496, 1.1);
      // near, big frozen pines at both edges + a few snow piles
      pine(10, 478, 250, 112, '#3f625f', '#27423f', 1, true); pine(950, 478, 250, 112, '#3f625f', '#27423f', 1, true);
      ell(520, 504, 90, 9, '#f6fafd'); ell(425, 504, 70, 8, '#f6fafd');
    });
    // ---- the playable layer: snow-covered ground, ledges, wood, rock and cover, painted from MAPS.frozen.solids (x -40..1000, y 200..600 at 1.5x) ----
    const K = 1.5;
    mk('frzFore', 1040 * K, 400 * K, (c) => {
      c.setTransform(K, 0, 0, K, 40 * K, -200 * K); const r = natRng(909);
      const cap = (l, t, w, d) => {                                                                                  // snow lying on a surface: flat top at t, soft overhang at the ends, scalloped underside
        const x1 = l + w, n = Math.max(2, Math.round(w / 15));
        c.beginPath(); c.moveTo(l - 3, t + d * 0.55); c.quadraticCurveTo(l - 3, t - 0.5, l + 4, t - 0.5); c.lineTo(x1 - 4, t - 0.5); c.quadraticCurveTo(x1 + 3, t - 0.5, x1 + 3, t + d * 0.55);
        for (let i = n; i > 0; i--) { const xa = l - 3 + (w + 6) * i / n, xb = l - 3 + (w + 6) * (i - 1) / n; c.quadraticCurveTo((xa + xb) / 2, t + d * (1 + r() * 0.35), xb, t + d * (0.55 + r() * 0.25)); }
        c.closePath(); c.fillStyle = lin(c, 0, t, 0, t + d, [[0, '#ffffff'], [0.6, '#eaf3fa'], [1, '#c9deee']]); c.fill(); c.strokeStyle = 'rgba(72,104,140,0.5)'; c.lineWidth = 1; c.stroke();
      };
      const below = (x, y, self) => { let b = 500; S2.forEach((s) => { if (s !== self && x > s[0] && x < s[0] + s[2] && s[1] >= y - 0.5 && s[1] < b) b = s[1]; }); return b; };
      // --- ground: frozen earth under a snow blanket ---
      c.fillStyle = lin(c, 0, 500, 0, 600, [[0, '#e9f2f9'], [0.05, '#c6d9e9'], [0.2, '#8fa7c0'], [1, '#4a586c']]); c.fillRect(-40, 500, 1040, 100);
      for (let i = 0; i < 6; i++) { const y = 514 + i * 14 + r() * 6; c.strokeStyle = i % 2 ? 'rgba(25,40,62,0.25)' : 'rgba(215,235,250,0.30)'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(-40, y); for (let x = -40; x <= 1000; x += 40) c.lineTo(x, y + (r() - 0.5) * 7); c.stroke(); }
      for (let i = 0; i < 42; i++) { const x = r() * 1040 - 40, y = 512 + r() * 80; c.fillStyle = r() < 0.5 ? 'rgba(40,56,78,0.35)' : 'rgba(225,240,252,0.28)'; c.beginPath(); c.ellipse(x, y, 3 + r() * 5, 1.6 + r() * 2, 0, 0, 6.2832); c.fill(); }
      for (let i = 0; i < 7; i++) { const x = r() * 1000 - 20; c.strokeStyle = 'rgba(190,235,255,0.5)'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(x, 505); c.lineTo(x + (r() - 0.5) * 14, 530); c.lineTo(x + (r() - 0.5) * 22, 560); c.stroke(); }
      c.beginPath(); c.moveTo(-40, 500); for (let x = -40; x <= 1000; x += 20) c.quadraticCurveTo(x + 10, 500 + 5 + r() * 5, x + 20, 500 + 2 + r() * 3); c.lineTo(1000, 499.5); c.lineTo(-40, 499.5); c.closePath(); c.fillStyle = lin(c, 0, 500, 0, 509, [[0, '#ffffff'], [1, '#dbe9f4']]); c.fill();
      [[345, 38], [615, 38], [185, 22], [775, 22]].forEach(([x, w]) => { c.fillStyle = 'rgba(176,222,244,0.9)'; c.beginPath(); c.ellipse(x, 501, w, 2.6, 0, 0, 6.2832); c.fill(); c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 1; c.beginPath(); c.moveTo(x - w * 0.5, 500.4); c.lineTo(x - w * 0.1, 500); c.stroke(); });   // frozen puddles (cosmetic)
      // --- soft shadows + wooden posts behind the ledges ---
      S2.forEach((s) => { const [l, t, w, h, kind, st] = s; if (kind === 'plat' && l < 940) { c.fillStyle = 'rgba(70,100,140,0.14)'; c.beginPath(); c.ellipse(l + w / 2, 499, w * 0.52, 4.5, 0, 0, 6.2832); c.fill(); } });
      S2.filter((s) => s[4] === 'plat' && s[5] === 'wood').forEach((s) => {
        const [l, t, w, h] = s;
        c.save(); c.globalAlpha = 0.62;                                                                                     // posts sit back in the scaffolding plane: paler + slimmer so they never read as a wall
        [l + 11, l + w - 11].forEach((px, i) => { const yb = below(px, t + h, s); c.fillStyle = lin(c, px - 2.5, 0, px + 2.5, 0, [[0, FZ.wood[0]], [0.6, FZ.wood[1]], [1, FZ.wood[2]]]); c.fillRect(px - 2.5, t + h - 1, 5, yb - t - h + 1); c.strokeStyle = 'rgba(40,24,12,0.7)'; c.lineWidth = 1; c.strokeRect(px - 2.5, t + h - 1, 5, yb - t - h + 1); c.fillStyle = '#f2f8fc'; c.fillRect(px - 4, yb - 2.5, 8, 3); });
        const yb = below(l + 11, t + h, s); if (yb - t < 140) { c.strokeStyle = FZ.wood[2]; c.lineWidth = 3; c.beginPath(); c.moveTo(l + 14, t + h); c.lineTo(l + w * 0.5 - 2, t + h + 16); c.moveTo(l + w - 14, t + h); c.lineTo(l + w * 0.5 + 2, t + h + 16); c.stroke(); }
        c.restore();
      });
      // --- ledges / blocks ---
      S2.forEach((s) => {
        const [l, t, w, h, kind, st] = s;
        if (kind === 'plat' && st === 'wood') {
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, FZ.wood[0]], [1, FZ.wood[2]]]); rr(c, l, t, w, h, 3); c.fill();
          c.strokeStyle = 'rgba(40,24,12,0.75)'; c.lineWidth = 1; for (let x = l + 14; x < l + w - 4; x += 14) { c.beginPath(); c.moveTo(x, t + 5); c.lineTo(x, t + h); c.stroke(); }
          rr(c, l, t, w, h, 3); c.stroke(); c.fillStyle = '#d2a36a'; for (let x = l + 7; x < l + w - 3; x += 14) c.fillRect(x, t + h - 5, 1.6, 1.6);
          cap(l, t, w, 7);
          for (let k = 0; k < Math.floor(w / 26); k++) fzIcicle(c, l + 12 + k * 26 + r() * 6, t + h - 1, 4 + r() * 2, 6 + r() * 11, 0);
        } else if (kind === 'plat') {
          rr(c, l, t, w, h, 4); c.fillStyle = lin(c, 0, t, 0, t + h, [[0, FZ.ice[0]], [0.5, FZ.ice[1]], [1, FZ.ice[2]]]); c.fill(); c.strokeStyle = FZ.out; c.lineWidth = 1; c.stroke();
          c.strokeStyle = 'rgba(255,255,255,0.65)'; c.lineWidth = 1; for (let x = l + 12; x < l + w - 6; x += 22 + r() * 10) { c.beginPath(); c.moveTo(x, t + 6); c.lineTo(x + 4 + r() * 4, t + h - 3); c.stroke(); }
          cap(l, t, w, 7);
          for (let k = 0; k < Math.floor(w / 20); k++) fzIcicle(c, l + 10 + k * 20 + r() * 6, t + h - 1.5, 4 + r() * 3, 8 + r() * 14, 0);
        } else if (kind === 'ground' && w < 900) {                                                                  // start docks + steps: frozen rock
          rr(c, l, t, w, h, 4); c.fillStyle = lin(c, 0, t, 0, t + h, [[0, FZ.rock[0]], [0.5, FZ.rock[1]], [1, FZ.rock[2]]]); c.fill(); c.strokeStyle = FZ.out; c.lineWidth = 1; c.stroke();
          c.strokeStyle = 'rgba(20,32,48,0.35)'; c.lineWidth = 1.3; for (let y = t + 14; y < t + h - 4; y += 15) { c.beginPath(); c.moveTo(l + 2, y); for (let x = l + 2; x < l + w; x += 14) c.lineTo(x + 14, y + (r() - 0.5) * 4); c.stroke(); }
          c.strokeStyle = 'rgba(200,232,250,0.55)'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(l + w * 0.6, t + 8); c.lineTo(l + w * 0.5, t + h * 0.5); c.lineTo(l + w * 0.58, t + h - 4); c.stroke();
          cap(l, t, w, h > 40 ? 9 : 7);
        } else if (kind === 'bunker') {                                                                              // central frozen rock = solid cover
          c.beginPath(); c.moveTo(l, t + h); c.lineTo(l, t + 14); c.quadraticCurveTo(l, t + 3, l + 12, t + 2); c.lineTo(l + w - 12, t + 2); c.quadraticCurveTo(l + w, t + 3, l + w, t + 14); c.lineTo(l + w, t + h); c.closePath();
          c.fillStyle = lin(c, l, 0, l + w, 0, [[0, '#a3afbb'], [0.5, '#76828f'], [1, '#4d5967']]); c.fill(); c.strokeStyle = FZ.out; c.lineWidth = 1.1; c.stroke();
          c.fillStyle = 'rgba(255,255,255,0.18)'; c.beginPath(); c.moveTo(l + 8, t + 14); c.lineTo(l + w * 0.45, t + 12); c.lineTo(l + w * 0.3, t + h - 6); c.lineTo(l + 6, t + h - 6); c.closePath(); c.fill();
          c.strokeStyle = 'rgba(20,32,48,0.4)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(l + w * 0.55, t + 10); c.lineTo(l + w * 0.5, t + h * 0.55); c.lineTo(l + w * 0.65, t + h); c.moveTo(l + w * 0.2, t + h * 0.6); c.lineTo(l + w * 0.4, t + h * 0.75); c.stroke();
          cap(l, t, w, 12); fzCrystals(c, l + w - 10, t + h, 0.55);
        } else if (kind === 'crate' && st === 'bags') {                                                              // snow drift pile
          c.beginPath(); c.moveTo(l, t + h); c.lineTo(l, t + h * 0.6); c.quadraticCurveTo(l + 2, t, l + w * 0.3, t); c.lineTo(l + w * 0.7, t); c.quadraticCurveTo(l + w - 2, t, l + w, t + h * 0.6); c.lineTo(l + w, t + h); c.closePath();
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#ffffff'], [0.6, '#e1edf6'], [1, '#b7cfe3']]); c.fill(); c.strokeStyle = 'rgba(72,104,140,0.5)'; c.lineWidth = 1; c.stroke();
          c.strokeStyle = 'rgba(130,165,200,0.45)'; c.beginPath(); c.moveTo(l + 10, t + h - 4); c.quadraticCurveTo(l + w / 2, t + h - 9, l + w - 10, t + h - 4); c.stroke();
        } else if (kind === 'crate') {                                                                               // wooden supply crate under a snow cap
          rr(c, l, t, w, h, 3); c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#b97c45'], [1, '#7f4f29']]); c.fill(); c.strokeStyle = 'rgba(40,24,12,0.8)'; c.lineWidth = 1.2; c.stroke();
          c.strokeStyle = 'rgba(60,34,16,0.7)'; c.lineWidth = 2; c.strokeRect(l + 3, t + 3, w - 6, h - 6); c.beginPath(); c.moveTo(l + 4, t + 4); c.lineTo(l + w - 4, t + h - 4); c.moveTo(l + w - 4, t + 4); c.lineTo(l + 4, t + h - 4); c.stroke();
          cap(l, t, w, 6);
        }
      });
    });
    mk('frzFade', 4, 128, (c) => { c.fillStyle = lin(c, 0, 0, 0, 128, [[0, 'rgba(40,52,72,0)'], [1, 'rgba(40,52,72,1)']]); c.fillRect(0, 0, 4, 128); });
  }
  function drawFrozenBackground(sc) {
    frozenTextures(sc);
    const im = (x, y, k, d, s) => sc.add.image(x, y, k).setOrigin(0, 0).setScale(s || 1).setDepth(d);
    sc.add.image(-1100, -500, 'frzSky').setOrigin(0, 0).setDisplaySize(3200, 1100).setDepth(-10);
    im(620, -60, 'frzSun', -9.9).setAlpha(0.8);
    const cl = im(-420, 10, 'frzClouds', -9.8, 1.6).setAlpha(0.8); sc.tweens.add({ targets: cl, x: -300, duration: 34000, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    im(-480, 60, 'frzMount', -9.5);
    im(-40, 150, 'frzBack', -7, 1 / 1.25);
    [[-1024, 0], [W, 0]].forEach(([x]) => { sc.add.tileSprite(x, -512, 1024, 1700, 'frzCliff').setOrigin(0, 0).setDepth(1.05); });
    sc.add.rectangle(-1100, 648, 3200, 900, 0x28344a).setOrigin(0, 0).setDepth(0.6);
    [-3, W].forEach((x) => sc.add.rectangle(x, -512, 3, 1200, 0x26324a).setOrigin(0, 0).setDepth(1.2));
  }
  // Frozen Outpost live effects - all decorative, no physics, all BEHIND the fighters (fighters are at depth 5): snowfall, ground mist, falling ice.
  function frozenFx(sc) {
    const flakes = [];
    for (let i = 0; i < 44; i++) {                                                                                  // gentle snowfall over the whole map (44 tiny sprites, one update loop)
      const z = Math.random(), f = sc.add.image(Phaser.Math.Between(-20, 980), Phaser.Math.Between(-20, 550), 'frzFlake').setDepth(2.5).setAlpha(0.45 + z * 0.45).setScale(0.45 + z * 0.9);
      flakes.push({ f, bx: f.x, vy: 16 + z * 34, ph: Math.random() * 6.28, amp: 8 + Math.random() * 14, fr: 0.5 + Math.random() * 0.8 });
    }
    let clock = 0;
    const upd = (t, dt) => {
      const d = Math.min(dt, 50) / 1000; clock += d;
      for (let i = 0; i < flakes.length; i++) { const k = flakes[i]; k.f.y += k.vy * d; if (k.f.y > 552) { k.f.y = -12; k.bx = Phaser.Math.Between(-20, 980); } k.f.x = k.bx + Math.sin(clock * k.fr + k.ph) * k.amp + clock * 0; }
    };
    sc.events.on('update', upd); sc.events.once('shutdown', () => sc.events.off('update', upd));
    [[120, 493, 2.2], [330, 497, 2.6], [600, 495, 2.4], [820, 493, 2.2], [480, 498, 3]].forEach(([x, y, s], i) => {   // low frozen mist drifting along the ground
      const m = sc.add.image(x, y, 'frzMist').setDepth(1.1).setAlpha(0.32).setScale(s, 1);
      sc.tweens.add({ targets: m, x: x + (i % 2 ? -50 : 50), alpha: { from: 0.22, to: 0.42 }, duration: 6000 + i * 1300, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    });
    let live = 0;                                                                                                   // falling ice: small / medium shards drop from the overhead icicles now and then and burst into snow on landing
    const drop = () => {
      if (live >= 5 || !sc.rects) return;
      const [ax, ay] = FZ_ICE[Phaser.Math.Between(0, FZ_ICE.length - 1)], x = ax + Phaser.Math.Between(-3, 3);
      let land = 500; sc.rects.forEach((r) => { if (x > r.l + 2 && x < r.r - 2 && r.t > ay && r.t < land) land = r.t; });
      const sz = Phaser.Math.FloatBetween(0.55, 1.15), s = sc.add.image(x, ay, 'frzShard').setOrigin(0.5, 0).setDepth(1.3).setScale(sz).setRotation(Phaser.Math.FloatBetween(-0.15, 0.15));
      live++;
      const dist = land - ay - 20 * sz;
      sc.tweens.add({
        targets: s, y: ay + dist, rotation: s.rotation + Phaser.Math.FloatBetween(-0.4, 0.4), duration: Math.sqrt(2 * dist / 1400) * 1000, ease: 'Quad.easeIn',
        onComplete: () => {
          live--; const gx = s.x, gy = land - 1; s.destroy();
          for (let k = 0; k < 6; k++) { const p = sc.add.image(gx, gy, 'frzPuff').setDepth(1.3).setScale(0.5 + Math.random() * 0.6).setAlpha(0.9); sc.tweens.add({ targets: p, x: gx + Phaser.Math.Between(-16, 16), y: gy - Phaser.Math.Between(2, 12), alpha: 0, scale: p.scale * 1.7, duration: Phaser.Math.Between(320, 620), ease: 'Quad.easeOut', onComplete: () => p.destroy() }); }
          for (let k = 0; k < 2; k++) { const c2 = sc.add.image(gx, gy - 2, 'frzShard').setDepth(1.3).setScale(0.22 * sz + 0.1).setRotation(Phaser.Math.FloatBetween(-1, 1)); sc.tweens.add({ targets: c2, x: gx + (k ? 9 : -9) + Phaser.Math.Between(-3, 3), y: [gy - 12, gy], alpha: 0, duration: 520, ease: 'Quad.easeOut', onComplete: () => c2.destroy() }); }
        }
      });
    };
    const next = () => sc.time.delayedCall(Phaser.Math.Between(900, 3600), () => { drop(); if (Math.random() < 0.25) sc.time.delayedCall(Phaser.Math.Between(150, 500), drop); next(); });
    next();
  }

  // =====================  ABANDONED SCHOOL / HOSPITAL / FACTORY: shared helpers  =====================
  // Same method as every other map: artwork is painted ONCE into cached canvas textures; the SAME MAPS.<id>.solids list drives collision, bullets,
  // robot navigation and the painted platforms. Decorations (windows, curtains, buses, pipes...) are back-layer only and have no physics.
  const XK = 1.25, XF = 1.5;                                                        // back layer painted at 1.25x, platform layer at 1.5x
  function xkit(sc) {
    const tm = sc.textures;
    return {
      tm,
      mk: (key, w, h, fn) => { const t = tm.createCanvas(key, w, h), c = t.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round'; fn(c); t.refresh(); return t; },
      lin: (c, x0, y0, x1, y1, st) => { const g = c.createLinearGradient(x0, y0, x1, y1); st.forEach(([o, col]) => g.addColorStop(o, col)); return g; },
      rr: (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath(); },
      ell: (c, x, y, rx, ry, f) => { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, 6.2832); c.fillStyle = f; c.fill(); },
      mote: (key, rgb) => { if (tm.exists(key)) return; const t = tm.createCanvas(key, 8, 8), c = t.getContext('2d'), g = c.createRadialGradient(4, 4, 0, 4, 4, 4); g.addColorStop(0, 'rgba(' + rgb + ',0.95)'); g.addColorStop(1, 'rgba(' + rgb + ',0)'); c.fillStyle = g; c.fillRect(0, 0, 8, 8); t.refresh(); }
    };
  }
  // The playable layer: ground + every solid of MAPS[id].solids, painted with the map's own palette (th.ground(c) / th.solid(c, s, below)).
  function xFore(sc, key, id, th) {
    const { mk } = xkit(sc), S2 = MAPS[id].solids;
    mk(key, 1040 * XF, 400 * XF, (c) => {
      c.setTransform(XF, 0, 0, XF, 40 * XF, -200 * XF);
      const below = (x, y, self) => { let b = 500; S2.forEach((s) => { if (s !== self && x > s[0] && x < s[0] + s[2] && s[1] >= y - 0.5 && s[1] < b) b = s[1]; }); return b; };
      th.ground(c);
      S2.forEach((s) => { if (s[4] === 'plat' && s[0] > 20 && s[0] + s[2] < 940) { c.fillStyle = 'rgba(0,0,0,0.13)'; c.beginPath(); c.ellipse(s[0] + s[2] / 2, 499, s[2] * 0.5, 4, 0, 0, 6.2832); c.fill(); } });
      S2.forEach((s) => th.solid(c, s, below));
    });
  }
  // Common scene setup for the three abandoned maps: collision bodies from the solids list + painted layers + the map's live effects.
  function xSceneBuild(sc, id, foreKey, fx) {
    sc.solids = sc.physics.add.staticGroup(); sc.rects = [];
    MAPS[id].solids.forEach(([l, t, w, h, kind]) => {
      const z = sc.add.rectangle(l + w / 2, t + h / 2, w, h, 0xffffff, 0); sc.physics.add.existing(z, true); sc.solids.add(z);
      sc.rects.push({ l, r: l + w, t, b: t + h, kind });
    });
    sc.add.image(-40, 200, foreKey).setOrigin(0, 0).setScale(1 / XF).setDepth(1);
    if (fx) fx(sc);
  }
  // Side walls (outside the 960-wide arena) + the black void below the floor, same idea as the other maps.
  function xFrame(sc, tileKey, tint, voidCol) {
    [[-1024, 0], [W, 0]].forEach(([x]) => { sc.add.tileSprite(x, -512, 1024, 1700, tileKey).setOrigin(0, 0).setDepth(1.05); });
    sc.add.rectangle(-1100, 648, 3200, 900, voidCol).setOrigin(0, 0).setDepth(0.6);
    [-3, W].forEach((x) => sc.add.rectangle(x, -512, 3, 1200, tint).setOrigin(0, 0).setDepth(1.2));
  }
  // Small ambient helpers shared by the three maps (all decorative, all behind the fighters at depth < 5).
  function xDust(sc, key, n, x0, x1, y0, y1, aMax) {
    for (let i = 0; i < n; i++) {
      const m = sc.add.image(Phaser.Math.Between(x0, x1), Phaser.Math.Between(y0, y1), key).setDepth(2.5).setAlpha(0).setScale(Phaser.Math.FloatBetween(0.6, 1.5));
      sc.tweens.add({ targets: m, x: m.x + Phaser.Math.Between(-80, 90), y: m.y + Phaser.Math.Between(-24, 30), alpha: { from: 0, to: Phaser.Math.FloatBetween(0.25, aMax) }, duration: Phaser.Math.Between(3600, 7000), yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: Phaser.Math.Between(0, 3000) });
    }
  }
  // =====================  ABANDONED SCHOOL artwork  =====================
  // Layers: overcast sky + far trees / buses (back), a three-storey school with broken windows, a cut-away classroom, a stopped clock (back),
  // concrete slabs, classroom floors, rubble wall and old desks (platform layer). Curtains, dust and leaves are small decorative sprites.
  const SCH_CURT = [[239, 175], [411, 175], [669, 175], [153, 275], [755, 275], [239, 372], [583, 372]];       // windows that get a swaying curtain [x, y]
  function schoolTextures(sc) {
    const { tm, mk, lin, rr, ell } = xkit(sc); if (tm.exists('schFore')) return;
    mk('schSky', 4, 1100, (c) => { c.fillStyle = lin(c, 0, 0, 0, 1100, [[0, '#7f8d9a'], [0.35, '#a9b4bb'], [0.55, '#ccd2d0'], [1, '#e1e3dc']]); c.fillRect(0, 0, 4, 1100); });
    mk('schCurtain', 20, 46, (c) => {
      c.beginPath(); c.moveTo(1, 0); c.lineTo(19, 0); c.lineTo(18, 30); c.lineTo(16, 40); c.lineTo(14, 32); c.lineTo(11, 46); c.lineTo(8, 34); c.lineTo(5, 42); c.lineTo(2, 30); c.closePath();
      c.fillStyle = lin(c, 0, 0, 20, 0, [[0, '#a79c7e'], [0.5, '#8d8467'], [1, '#6d684f']]); c.fill(); c.strokeStyle = 'rgba(40,36,26,0.5)'; c.lineWidth = 0.9; c.stroke();
      c.strokeStyle = 'rgba(40,36,26,0.35)'; for (let x = 5; x < 19; x += 4) { c.beginPath(); c.moveTo(x, 2); c.lineTo(x + 0.5, 30); c.stroke(); }
    });
    mk('schLeaf', 8, 8, (c) => { c.fillStyle = '#7c8a3c'; c.beginPath(); c.ellipse(4, 4, 3.4, 1.8, 0.6, 0, 6.2832); c.fill(); c.strokeStyle = '#4d5a22'; c.lineWidth = 0.6; c.beginPath(); c.moveTo(1.5, 5.4); c.lineTo(6.6, 2.6); c.stroke(); });
    mk('schWall', 256, 256, (c) => {
      c.fillStyle = '#6e665e'; c.fillRect(0, 0, 256, 256);
      for (let y = 0; y < 256; y += 16) for (let x = ((y / 16) % 2) * 16 - 16; x < 256; x += 32) { const v = (x * 7 + y * 13) % 5; c.fillStyle = ['#7a6f65', '#6a6059', '#82766b', '#645c55', '#756a60'][v]; c.fillRect(x + 1, y + 1, 30, 14); }
      c.fillStyle = 'rgba(60,90,50,0.35)'; for (let i = 0; i < 7; i++) { c.beginPath(); c.ellipse((i * 97) % 256, (i * 53) % 256, 30, 12, 0, 0, 6.2832); c.fill(); }
    });
    // ---------- back layer: x -40..1000, y 0..540 ----------
    mk('schBack', 1040 * XK, 540 * XK, (c) => {
      c.setTransform(XK, 0, 0, XK, 40 * XK, 0); const r = natRng(1313);
      const haze = (a) => { c.save(); c.globalCompositeOperation = 'source-atop'; c.fillStyle = 'rgba(205,212,212,' + a + ')'; c.fillRect(-40, 0, 1040, 540); c.restore(); };
      // far tree line + rolling overgrown field
      for (let x = -60; x < 1020; x += 34) { const h = 40 + r() * 44; ell(c, x, 470 - h * 0.35, 34 + r() * 14, h, '#6f8160'); }
      ell(c, 480, 520, 700, 60, '#7a8a62'); haze(0.40);
      // distant abandoned school buses (left and right)
      const bus = (x, by, s, flip) => {
        c.save(); c.translate(x, by); c.scale(flip * s, s);
        c.fillStyle = 'rgba(70,80,70,0.3)'; c.beginPath(); c.ellipse(46, 1, 54, 4, 0, 0, 6.2832); c.fill();
        c.fillStyle = lin(c, 0, -42, 0, 0, [[0, '#b7a35a'], [1, '#8d7c3e']]); rr(c, 0, -44, 96, 42, 5); c.fill(); c.strokeStyle = 'rgba(50,44,24,0.6)'; c.lineWidth = 1.2; c.stroke();
        c.fillStyle = '#44504f'; for (let i = 0; i < 5; i++) { c.fillRect(6 + i * 15, -37, 11, 14); } c.strokeStyle = 'rgba(30,30,24,0.7)'; c.lineWidth = 1; for (let i = 0; i < 5; i++) c.strokeRect(6 + i * 15, -37, 11, 14);
        c.strokeStyle = 'rgba(220,225,220,0.7)'; c.beginPath(); c.moveTo(8, -34); c.lineTo(15, -26); c.moveTo(15, -36); c.lineTo(11, -28); c.moveTo(66, -36); c.lineTo(74, -27); c.stroke();                // cracked panes
        c.fillStyle = '#2a2d2b'; c.fillRect(2, -16, 94, 3); c.fillStyle = '#33322a'; c.fillRect(86, -30, 10, 14);
        [16, 72].forEach((wx) => { c.fillStyle = '#26282a'; c.beginPath(); c.arc(wx, -3, 8.5, 0, 6.2832); c.fill(); c.fillStyle = '#6e7478'; c.beginPath(); c.arc(wx, -3, 3.4, 0, 6.2832); c.fill(); });
        c.fillStyle = '#5d7a45'; for (let k = 0; k < 14; k++) { c.beginPath(); c.moveTo(3 + k * 6.6, -44); c.lineTo(5 + k * 6.6, -52 - (k * 7 % 6)); c.lineTo(7 + k * 6.6, -44); c.fill(); }   // grass growing on the roof
        c.restore();
      };
      bus(18, 480, 0.82, 1); bus(944, 480, 0.82, -1); haze(0.22);
      // ----- the school -----
      const BX = 110, BW = 740, TOP = 150, BASE = 492;
      ell(c, 480, BASE + 2, 420, 8, 'rgba(50,56,50,0.3)');
      c.fillStyle = lin(c, 0, TOP, 0, BASE, [[0, '#8c8176'], [1, '#756b61']]); c.fillRect(BX, TOP, BW, BASE - TOP);
      c.fillStyle = 'rgba(40,32,28,0.16)'; for (let y = TOP + 6; y < BASE; y += 8) c.fillRect(BX, y, BW, 1);                         // brick courses
      c.fillStyle = '#5f574f'; c.fillRect(BX - 8, TOP - 10, BW + 16, 12); c.fillStyle = '#a49a8c'; c.fillRect(BX - 8, TOP - 10, BW + 16, 3);     // roof cornice
      [250, 350].forEach((y) => { c.fillStyle = '#968c80'; c.fillRect(BX, y - 3, BW, 5); c.fillStyle = 'rgba(0,0,0,0.18)'; c.fillRect(BX, y + 2, BW, 3); });  // floor bands
      // clock tower
      c.fillStyle = lin(c, 0, 62, 0, TOP, [[0, '#8f8479'], [1, '#776d63']]); c.fillRect(430, 62, 100, TOP - 62); c.fillStyle = '#5f574f'; c.fillRect(424, 58, 112, 8);
      c.beginPath(); c.moveTo(424, 58); c.lineTo(480, 22); c.lineTo(536, 58); c.closePath(); c.fillStyle = '#4e5a58'; c.fill(); c.strokeStyle = 'rgba(30,36,34,0.7)'; c.lineWidth = 1.2; c.stroke();
      c.fillStyle = '#617571'; c.beginPath(); c.moveTo(480, 22); c.lineTo(536, 58); c.lineTo(510, 58); c.closePath(); c.fill();
      for (let k = 0; k < 7; k++) { c.fillStyle = '#6d8a52'; c.beginPath(); c.moveTo(424 + k * 16, 58); c.lineTo(430 + k * 16, 51 - (k * 5 % 5)); c.lineTo(436 + k * 16, 58); c.fill(); }
      const cx = 480, cy = 104;                                                                                                    // damaged clock
      ell(c, cx, cy, 27, 27, '#4a4540'); ell(c, cx, cy, 23, 23, '#d8d2bf'); c.strokeStyle = '#3a342d'; c.lineWidth = 1.2; for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6; c.beginPath(); c.moveTo(cx + Math.sin(a) * 19, cy - Math.cos(a) * 19); c.lineTo(cx + Math.sin(a) * 22, cy - Math.cos(a) * 22); c.stroke(); }
      c.lineWidth = 2.2; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx - 9, cy - 12); c.stroke(); c.lineWidth = 1.6; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + 14, cy + 3); c.stroke();
      c.strokeStyle = '#2d2a26'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(cx + 6, cy - 22); c.lineTo(cx + 1, cy - 8); c.lineTo(cx + 12, cy + 4); c.lineTo(cx + 9, cy + 20); c.stroke();      // crack across the face
      ell(c, cx, cy, 2.4, 2.4, '#2d2a26'); c.fillStyle = '#d8d2bf'; c.beginPath(); c.moveTo(cx - 24, cy + 4); c.lineTo(cx - 16, cy + 2); c.lineTo(cx - 20, cy + 14); c.closePath(); c.fillStyle = '#5a554d'; c.fill();     // missing piece of the face
      c.fillStyle = '#c9c1ad'; c.font = 'bold 9px Arial'; c.textAlign = 'center'; c.fillText('OAKWOOD SCHOOL', 480, 146); c.textAlign = 'left';
      // windows: 8 columns x 3 floors, cut-away classroom on floor 2 (cols 2-5)
      const win = (x, y, broken, desk, ci) => {
        c.fillStyle = '#4b4f4e'; c.fillRect(x - 3, y - 3, 58, 58); c.fillStyle = lin(c, 0, y, 0, y + 52, [[0, '#4d6270'], [1, '#2f3d47']]); c.fillRect(x, y, 52, 52);
        if (desk) { c.fillStyle = '#1e272e'; c.fillRect(x + 5, y + 36, 16, 3); c.fillRect(x + 6, y + 39, 2, 11); c.fillRect(x + 18, y + 39, 2, 11); c.fillRect(x + 31, y + 40, 12, 3); c.fillRect(x + 32, y + 33, 2, 8); c.fillRect(x + 41, y + 43, 2, 7); }
        c.fillStyle = 'rgba(190,210,225,0.18)'; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 22, y); c.lineTo(x, y + 30); c.closePath(); c.fill();
        c.strokeStyle = '#a9a595'; c.lineWidth = 2.4; c.strokeRect(x, y, 52, 52); c.lineWidth = 1.8; c.beginPath(); c.moveTo(x + 26, y); c.lineTo(x + 26, y + 52); c.moveTo(x, y + 26); c.lineTo(x + 52, y + 26); c.stroke();
        c.fillStyle = '#9d988a'; c.fillRect(x - 5, y + 54, 62, 4);
        if (broken) { c.strokeStyle = 'rgba(225,235,240,0.75)'; c.lineWidth = 0.9; const px = x + 8 + r() * 36, py = y + 8 + r() * 36; for (let k = 0; k < 6; k++) { const a = k * 1.05 + r(); c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(a) * (10 + r() * 14), py + Math.sin(a) * (10 + r() * 14)); c.stroke(); }
          c.fillStyle = '#1a2026'; c.beginPath(); c.moveTo(x + 30, y); c.lineTo(x + 52, y); c.lineTo(x + 52, y + 14); c.lineTo(x + 44, y + 8); c.lineTo(x + 38, y + 14); c.closePath(); c.fill(); }
      };
      const winX = (i) => 153 + i * 86;
      for (let row = 0; row < 3; row++) for (let i = 0; i < 8; i++) {
        const x = winX(i), y = [175, 275, 372][row];
        if (row === 1 && i >= 2 && i <= 5) continue;                                              // cut-away classroom
        if (row === 2 && (i === 3 || i === 4)) continue;                                          // entrance
        win(x, y, (i * 3 + row * 5) % 4 === 0, (i + row) % 3 === 0, i);
      }
      // cut-away classroom with a dusty blackboard and old desks
      const CX0 = 318, CX1 = 642, CY0 = 252, CY1 = 346;
      c.save(); c.beginPath(); c.moveTo(CX0, CY0); for (let x = CX0; x < CX1; x += 27) c.lineTo(x + 13, CY0 + ((x / 27) % 2 ? 6 : -2)); c.lineTo(CX1, CY0); c.lineTo(CX1 + 6, CY0 + 40); c.lineTo(CX1, CY1); c.lineTo(CX0, CY1); c.lineTo(CX0 - 6, CY0 + 50); c.closePath(); c.clip();
      c.fillStyle = lin(c, 0, CY0, 0, CY1, [[0, '#5d6a68'], [1, '#444f4e']]); c.fillRect(CX0 - 8, CY0 - 8, CX1 - CX0 + 16, 110);
      c.fillStyle = '#2f3c37'; c.fillRect(372, 266, 184, 52); c.strokeStyle = '#7a5a36'; c.lineWidth = 3; c.strokeRect(372, 266, 184, 52);                      // blackboard
      c.fillStyle = 'rgba(225,230,225,0.45)'; c.fillRect(380, 276, 70, 2); c.fillRect(380, 284, 54, 2); c.fillRect(380, 292, 88, 2); c.fillRect(480, 278, 30, 2); c.fillStyle = 'rgba(225,230,225,0.18)'; c.fillRect(372, 318, 184, 3);
      c.fillStyle = 'rgba(225,230,225,0.22)'; c.beginPath(); c.ellipse(455, 296, 40, 14, 0, 0, 6.2832); c.fill();                                    // dust smear
      c.fillStyle = '#3d3a35'; c.fillRect(CX0, 336, CX1 - CX0, 10);
      [[340, 0.9], [400, 1], [455, 1], [520, 1], [580, 0.9]].forEach(([dx, s], i) => { c.save(); c.translate(dx, 336); c.scale(s, s); c.fillStyle = '#6b5439'; c.fillRect(-12, -16, 24, 4); c.fillStyle = '#2a2c2c'; c.fillRect(-10, -12, 2, 12); c.fillRect(8, -12, 2, 12); if (i % 2) { c.fillRect(-4, -26, 2, 10); c.fillRect(-4, -26, 12, 2); } c.restore(); });
      c.restore();
      c.strokeStyle = 'rgba(30,26,22,0.7)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(CX0, CY0); for (let x = CX0; x < CX1; x += 27) c.lineTo(x + 13, CY0 + ((x / 27) % 2 ? 6 : -2)); c.lineTo(CX1, CY0); c.stroke();
      // entrance: porch, double doors (one hanging off its hinge), steps
      c.fillStyle = '#968c80'; c.fillRect(436, 398, 88, 8); c.fillStyle = '#6b6258'; c.fillRect(438, 406, 84, 86);
      c.fillStyle = '#4c4a43'; c.fillRect(444, 412, 32, 80); c.save(); c.translate(484, 412); c.transform(1, 0.06, 0, 1, 0, 0); c.fillStyle = '#58503f'; c.fillRect(0, 0, 32, 80); c.restore();
      c.fillStyle = '#26302f'; c.fillRect(450, 420, 20, 26); c.fillStyle = '#26302f'; c.fillRect(490, 424, 20, 22); c.strokeStyle = 'rgba(225,235,240,0.55)'; c.beginPath(); c.moveTo(455, 424); c.lineTo(466, 440); c.stroke();
      c.fillStyle = '#9d9588'; c.fillRect(430, 484, 100, 8);
      // ivy + overgrowth climbing the facade, bushes at the base, small trees
      const ivy = (x, y0, h, w) => { for (let i = 0; i < 26; i++) ell(c, x + (r() - 0.5) * w, y0 + r() * h, 6 + r() * 8, 5 + r() * 6, ['#4c6a3c', '#5b7b45', '#3e5a33'][i % 3]); };
      ivy(122, 330, 150, 26); ivy(838, 300, 190, 26); ivy(300, 440, 50, 70); ivy(668, 440, 50, 70); ivy(150, 190, 70, 18);
      const bush = (x, by, s) => { [[-14, -8, 14], [0, -14, 17], [15, -8, 14], [-3, -4, 14]].forEach(([dx, dy, rad], i) => ell(c, x + dx * s, by + dy * s, rad * s, rad * 0.8 * s, ['#4d6b3b', '#5e7e47', '#3f5b31', '#566f3d'][i])); };
      [60, 130, 215, 372, 592, 745, 832, 905].forEach((x, i) => bush(x, 497, 0.9 + (i % 3) * 0.2));
      const tree = (x, by, s) => { c.fillStyle = '#4b3d2f'; c.beginPath(); c.moveTo(x - 4 * s, by); c.lineTo(x - 2 * s, by - 60 * s); c.lineTo(x + 2 * s, by - 60 * s); c.lineTo(x + 4 * s, by); c.fill(); [[-16, -66, 22], [10, -76, 24], [0, -92, 22], [20, -62, 18], [-20, -84, 16]].forEach(([dx, dy, rad], i) => ell(c, x + dx * s, by + dy * s, rad * s, rad * 0.85 * s, ['#456337', '#58783f', '#3b5530', '#4d6c3b', '#62824a'][i])); };
      tree(34, 497, 1.1); tree(926, 497, 1.1); tree(190, 497, 0.8); tree(770, 497, 0.8);
    });
    // ---------- platform layer ----------
    xFore(sc, 'schFore', 'school', {
      ground(c) {
        const r = natRng(11); c.fillStyle = lin(c, 0, 500, 0, 600, [[0, '#8a867b'], [0.08, '#6a665d'], [1, '#34322d']]); c.fillRect(-40, 500, 1040, 100);
        c.strokeStyle = 'rgba(20,18,14,0.35)'; c.lineWidth = 1.3; for (let i = 0; i < 14; i++) { let x = r() * 1000 - 20, y = 506; c.beginPath(); c.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (r() - 0.5) * 24; y += 10 + r() * 14; c.lineTo(x, y); } c.stroke(); }
        c.fillStyle = 'rgba(20,18,14,0.3)'; for (let i = 0; i < 50; i++) { c.beginPath(); c.ellipse(r() * 1040 - 40, 512 + r() * 80, 3 + r() * 5, 1.5 + r() * 2, 0, 0, 6.2832); c.fill(); }
        c.fillStyle = '#a7a398'; c.fillRect(-40, 500, 1040, 3); c.fillStyle = 'rgba(0,0,0,0.18)'; c.fillRect(-40, 503, 1040, 2);
        c.fillStyle = '#5f7f45'; for (let x = -40; x < 1000; x += 5 + r() * 9) { if (r() < 0.55) { const h = 3 + r() * 6; c.beginPath(); c.moveTo(x, 501); c.lineTo(x + 1.6, 501 - h); c.lineTo(x + 3.4, 501); c.fill(); } }
        [[300, 30], [660, 30]].forEach(([x, w]) => { c.fillStyle = 'rgba(120,150,170,0.55)'; c.beginPath(); c.ellipse(x, 501, w, 2.4, 0, 0, 6.2832); c.fill(); });
      },
      solid(c, s, below) {
        const [l, t, w, h, kind, st] = s, r = natRng(l * 7 + t);
        const tufts = (n) => { c.fillStyle = '#668546'; for (let i = 0; i < n; i++) { const x = l + 4 + r() * (w - 8), hh = 3 + r() * 5; c.beginPath(); c.moveTo(x, t); c.lineTo(x + 1.4, t - hh); c.lineTo(x + 3, t); c.fill(); } };
        const crackL = (n) => { c.strokeStyle = 'rgba(24,20,16,0.5)'; c.lineWidth = 1.1; for (let i = 0; i < n; i++) { let x = l + 8 + r() * (w - 16), y = t + 2; c.beginPath(); c.moveTo(x, y); for (let k = 0; k < 3; k++) { x += (r() - 0.5) * 12; y += 3 + r() * (h / 3); c.lineTo(x, Math.min(y, t + h - 1)); } c.stroke(); } };
        if (kind === 'plat' && st === 'slab') {                                                                      // concrete slab with exposed rebar
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#c3c0b6'], [0.4, '#a9a69c'], [1, '#6f6c64']]); c.fillRect(l, t, w, h); c.strokeStyle = 'rgba(30,28,24,0.7)'; c.lineWidth = 1.1; c.strokeRect(l, t, w, h);
          c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(l + 1, t + 1, w - 2, 2); crackL(2);
          c.strokeStyle = '#7a4a2e'; c.lineWidth = 1.4; for (let k = 0; k < 3; k++) { const x = l + 14 + k * (w - 28) / 2; c.beginPath(); c.moveTo(x, t + h); c.lineTo(x + (k - 1) * 2, t + h + 6 + r() * 6); c.stroke(); }
          tufts(Math.floor(w / 18));
        } else if (kind === 'plat') {                                                                               // classroom wooden floor, broken, joists showing
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#9c7b52'], [1, '#5f4630']]); c.fillRect(l, t, w, h); c.strokeStyle = 'rgba(32,22,12,0.75)'; c.lineWidth = 1; c.strokeRect(l, t, w, h);
          for (let x = l + 12 + r() * 6; x < l + w - 6; x += 16 + r() * 8) { c.beginPath(); c.moveTo(x, t + 1); c.lineTo(x, t + h); c.stroke(); }
          c.fillStyle = '#e0c898'; c.fillRect(l + 1, t, w - 2, 2);
          c.fillStyle = '#53402b'; for (let k = 0; k < 3; k++) { const x = l + 12 + k * (w - 34) / 2; c.fillRect(x, t + h, 6, 7 + r() * 5); }
          c.fillStyle = '#9fa89a'; c.beginPath(); c.moveTo(l + w - 14, t); c.lineTo(l + w - 6, t - 0.5); c.lineTo(l + w - 10, t + 5); c.closePath(); c.fill(); tufts(Math.floor(w / 28));
        } else if (kind === 'ground' && w < 900) {                                                                  // broken classroom floor block / stairs
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#b9b5aa'], [1, '#6a665d']]); c.fillRect(l, t, w, h); c.strokeStyle = 'rgba(30,28,24,0.7)'; c.lineWidth = 1.1; c.strokeRect(l, t, w, h);
          if (h > 30) { c.fillStyle = '#5f7a68'; for (let x = l + 1; x < l + w - 4; x += 12) { c.fillRect(x, t + 1, 6, 4); c.fillStyle = c.fillStyle === '#5f7a68' ? '#d8d2bf' : '#5f7a68'; c.fillRect(x + 6, t + 1, 6, 4); c.fillStyle = '#5f7a68'; } }
          c.fillStyle = 'rgba(255,255,255,0.4)'; c.fillRect(l + 1, t + 5, w - 2, 1.5); crackL(1); tufts(Math.floor(w / 24));
        } else if (kind === 'bunker') {                                                                             // collapsed brick wall
          c.fillStyle = '#8f6e5a'; c.fillRect(l, t, w, h); for (let y = t; y < t + h; y += 9) for (let x = l + ((Math.round((y - t) / 9)) % 2 ? 0 : 9) - 9; x < l + w; x += 18) { const v = Math.floor(r() * 4); c.fillStyle = ['#9a7660', '#85644f', '#a58068', '#7a5a47'][v]; const xx = Math.max(x + 1, l), ww = Math.min(x + 17, l + w) - xx; if (ww > 0 && r() > 0.06) c.fillRect(xx, y + 1, ww, 7); }
          c.fillStyle = '#b9b3a4'; c.beginPath(); c.moveTo(l + 4, t + h); c.lineTo(l + 4, t + 14); c.lineTo(l + 20, t + 8); c.lineTo(l + 26, t + h); c.closePath(); c.fill(); c.strokeStyle = 'rgba(30,24,18,0.8)'; c.lineWidth = 1.2; c.strokeRect(l, t, w, h);
          c.fillStyle = 'rgba(255,255,255,0.3)'; c.fillRect(l + 1, t + 1, w - 2, 2); tufts(5);
        } else if (kind === 'crate' && st === 'bags') {                                                             // rubble / plaster pile
          c.beginPath(); c.moveTo(l, t + h); c.lineTo(l + 4, t + h * 0.55); c.lineTo(l + w * 0.25, t + 2); c.lineTo(l + w * 0.7, t); c.lineTo(l + w - 4, t + h * 0.5); c.lineTo(l + w, t + h); c.closePath(); c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#b2aea2'], [1, '#6d695f']]); c.fill(); c.strokeStyle = 'rgba(30,28,24,0.7)'; c.lineWidth = 1; c.stroke();
          c.fillStyle = '#8f6e5a'; for (let i = 0; i < 5; i++) c.fillRect(l + 6 + r() * (w - 18), t + 4 + r() * (h - 9), 7, 4);
        } else if (kind === 'crate') {                                                                              // old school desk
          c.fillStyle = '#7a5b3a'; c.fillRect(l, t, w, 9); c.fillStyle = '#a07b4f'; c.fillRect(l, t, w, 3); c.strokeStyle = 'rgba(30,20,10,0.8)'; c.lineWidth = 1.1; c.strokeRect(l, t, w, 9);
          c.fillStyle = '#3d4a54'; c.fillRect(l + 3, t + 9, 3, h - 9); c.fillRect(l + w - 6, t + 9, 3, h - 9); c.fillRect(l + 3, t + h * 0.55, w - 6, 3); c.fillStyle = '#6b5439'; c.fillRect(l + 6, t + 15, w - 12, 8); c.strokeStyle = 'rgba(30,20,10,0.7)'; c.strokeRect(l + 6, t + 15, w - 12, 8);
          c.strokeStyle = 'rgba(30,20,10,0.7)'; c.strokeRect(l, t, w, h);
        }
      }
    });
  }
  function schoolFx(sc) {
    xkit(sc).mote('schDust', '225,215,190'); xDust(sc, 'schDust', 12, 40, 920, 110, 480, 0.55);
    SCH_CURT.forEach(([x, y], i) => {                                                                              // torn curtains moving slightly in the wind
      const k = sc.add.image(x + 26, y + 2, 'schCurtain').setOrigin(0.5, 0).setDepth(-6.9).setScale(1.4, 1.1);
      sc.tweens.add({ targets: k, angle: { from: -2.5, to: 4.5 }, scaleX: { from: 1.3, to: 1.65 }, duration: 1800 + i * 230, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    });
    for (let i = 0; i < 6; i++) {                                                                                  // occasional falling leaves
      const lf = sc.add.image(0, -20, 'schLeaf').setDepth(2.4).setAlpha(0.9).setScale(Phaser.Math.FloatBetween(0.9, 1.4));
      const go = () => { lf.setPosition(Phaser.Math.Between(20, 940), Phaser.Math.Between(20, 80)).setAlpha(0.9); sc.tweens.add({ targets: lf, y: Phaser.Math.Between(470, 498), x: lf.x + Phaser.Math.Between(-120, 160), angle: Phaser.Math.Between(-300, 300), duration: Phaser.Math.Between(7000, 11000), ease: 'Sine.easeInOut', onComplete: () => { lf.setAlpha(0); sc.time.delayedCall(Phaser.Math.Between(1500, 9000), go); } }); };
      lf.setAlpha(0); sc.time.delayedCall(Phaser.Math.Between(500, 7000), go);
    }
  }
  function drawSchoolBackground(sc) {
    schoolTextures(sc);
    sc.add.image(-1100, -500, 'schSky').setOrigin(0, 0).setDisplaySize(3200, 1100).setDepth(-10);
    sc.add.image(-40, 0, 'schBack').setOrigin(0, 0).setScale(1 / XK).setDepth(-7);
    xFrame(sc, 'schWall', 0x2b2824, 0x23211e);
  }
  // =====================  ABANDONED HOSPITAL artwork  =====================
  // Pale green / cold blue / faded white. Back layer: a large hospital block with broken windows (beds and wheelchairs visible), a cut-away
  // ward with a damaged reception desk, cabinets and a stretcher, overgrown plants. Flickering lights, curtains and dust are tiny sprites.
  const HOS_LIGHTS = [[330, 342], [480, 342], [630, 342], [120, 300], [840, 300]];                          // [x, y] flickering ceiling lights in the cut-away corridors
  const HOS_CURT = [[108, 275], [200, 345], [738, 275], [830, 345], [358, 205], [542, 205], [450, 265]];                           // swaying curtains [x, y]
  function hospitalTextures(sc) {
    const { tm, mk, lin, rr, ell } = xkit(sc); if (tm.exists('hosFore')) return;
    mk('hosSky', 4, 1100, (c) => { c.fillStyle = lin(c, 0, 0, 0, 1100, [[0, '#6f8794'], [0.35, '#9fb5bd'], [0.55, '#c4d3d3'], [1, '#e1e9e4']]); c.fillRect(0, 0, 4, 1100); });
    mk('hosCurtain', 20, 46, (c) => {
      c.beginPath(); c.moveTo(1, 0); c.lineTo(19, 0); c.lineTo(18, 32); c.lineTo(15, 44); c.lineTo(12, 33); c.lineTo(9, 46); c.lineTo(6, 34); c.lineTo(2, 40); c.closePath();
      c.fillStyle = lin(c, 0, 0, 20, 0, [[0, '#b7d0c8'], [0.5, '#9bb9b0'], [1, '#7d9a93']]); c.fill(); c.strokeStyle = 'rgba(40,70,64,0.5)'; c.lineWidth = 0.9; c.stroke();
      c.strokeStyle = 'rgba(40,70,64,0.3)'; for (let x = 5; x < 19; x += 4) { c.beginPath(); c.moveTo(x, 2); c.lineTo(x + 0.5, 30); c.stroke(); }
    });
    mk('hosGlow', 96, 64, (c) => { c.translate(48, 10); c.scale(1, 0.8); const g = c.createRadialGradient(0, 0, 0, 0, 0, 48); g.addColorStop(0, 'rgba(210,245,235,0.75)'); g.addColorStop(1, 'rgba(210,245,235,0)'); c.fillStyle = g; c.fillRect(-48, -20, 96, 80); });
    mk('hosWall', 256, 256, (c) => {
      c.fillStyle = '#8fa09c'; c.fillRect(0, 0, 256, 256); for (let y = 0; y < 256; y += 32) for (let x = (y / 32 % 2) * 32; x < 256; x += 64) { c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(x, y, 64, 32); }
      c.strokeStyle = 'rgba(40,60,56,0.35)'; c.lineWidth = 1.6; for (let y = 0; y <= 256; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(256, y); c.stroke(); } for (let y = 0; y < 256; y += 32) for (let x = (y / 32 % 2) * 32; x <= 256; x += 64) { c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 32); c.stroke(); }
      c.fillStyle = 'rgba(70,110,80,0.3)'; for (let i = 0; i < 6; i++) { c.beginPath(); c.ellipse((i * 83) % 256, (i * 61) % 256, 34, 12, 0, 0, 6.2832); c.fill(); }
    });
    mk('hosBack', 1040 * XK, 540 * XK, (c) => {
      c.setTransform(XK, 0, 0, XK, 40 * XK, 0); const r = natRng(4242);
      const haze = (a) => { c.save(); c.globalCompositeOperation = 'source-atop'; c.fillStyle = 'rgba(206,222,220,' + a + ')'; c.fillRect(-40, 0, 1040, 540); c.restore(); };
      for (let x = -60; x < 1020; x += 40) { const h = 30 + r() * 40; ell(c, x, 475 - h * 0.3, 40 + r() * 14, h, '#79907f'); }
      haze(0.45);
      // two wings + central block
      const BASE = 492;
      const block = (x, y, w, col0, col1) => { c.fillStyle = lin(c, 0, y, 0, BASE, [[0, col0], [1, col1]]); c.fillRect(x, y, w, BASE - y); c.fillStyle = '#6f817f'; c.fillRect(x - 4, y - 7, w + 8, 8); c.fillStyle = '#c3d0cc'; c.fillRect(x - 4, y - 7, w + 8, 2.5); };
      block(40, 250, 250, '#aab9b5', '#8a9b98'); block(670, 250, 250, '#aab9b5', '#8a9b98'); block(250, 150, 460, '#b6c4c0', '#93a4a1');
      c.fillStyle = 'rgba(40,60,56,0.10)'; for (let y = 160; y < BASE; y += 40) c.fillRect(250, y, 460, 2);
      // roof: water tank, vent, tilted antenna
      c.fillStyle = '#7f8f8c'; c.fillRect(520, 118, 70, 26); c.fillStyle = '#6a7a77'; c.fillRect(526, 108, 58, 10); c.strokeStyle = '#4d5c5a'; c.lineWidth = 1.2; c.strokeRect(520, 118, 70, 26);
      c.strokeStyle = '#59686a'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(332, 143); c.lineTo(340, 100); c.moveTo(336, 118); c.lineTo(350, 114); c.moveTo(336, 128); c.lineTo(324, 124); c.stroke();
      // hospital cross sign (faded) + sign board
      c.fillStyle = '#d9e3df'; rr(c, 410, 156, 140, 34, 3); c.fill(); c.strokeStyle = '#5d706c'; c.lineWidth = 1.2; c.stroke();
      c.fillStyle = '#7fa59a'; c.fillRect(420, 163, 20, 20); c.fillStyle = '#d9e3df'; c.fillRect(428, 165, 4, 16); c.fillRect(422, 171, 16, 4);
      c.fillStyle = '#6e8680'; c.font = 'bold 11px Arial'; c.fillText('GENERAL', 448, 171); c.fillText('HOSPITAL', 448, 184);
      // windows: grid on wings and center; some show beds / wheelchairs
      const win = (x, y, w, h, kind, broken) => {
        c.fillStyle = '#51605e'; c.fillRect(x - 3, y - 3, w + 6, h + 6); c.fillStyle = lin(c, 0, y, 0, y + h, [[0, '#6c8794'], [1, '#3f5560']]); c.fillRect(x, y, w, h);
        if (kind === 'bed') { c.fillStyle = '#c8d6d4'; c.fillRect(x + 4, y + h - 18, w - 8, 7); c.fillStyle = '#2f3d44'; c.fillRect(x + 4, y + h - 11, 2, 11); c.fillRect(x + w - 6, y + h - 11, 2, 11); c.fillRect(x + 4, y + h - 24, 2, 13); c.fillStyle = '#9fb8b2'; c.fillRect(x + 6, y + h - 22, 10, 4); }
        if (kind === 'chair') { c.strokeStyle = '#1f2a30'; c.lineWidth = 1.6; c.beginPath(); c.arc(x + w / 2, y + h - 9, 8, 0, 6.2832); c.stroke(); c.beginPath(); c.moveTo(x + w / 2 - 8, y + h - 26); c.lineTo(x + w / 2 - 8, y + h - 12); c.lineTo(x + w / 2 + 10, y + h - 12); c.stroke(); }
        c.fillStyle = 'rgba(210,235,240,0.18)'; c.beginPath(); c.moveTo(x, y); c.lineTo(x + w * 0.5, y); c.lineTo(x, y + h * 0.6); c.closePath(); c.fill();
        c.strokeStyle = '#c9d3cf'; c.lineWidth = 2.2; c.strokeRect(x, y, w, h); c.lineWidth = 1.6; c.beginPath(); c.moveTo(x + w / 2, y); c.lineTo(x + w / 2, y + h); c.stroke(); c.fillStyle = '#a9b8b4'; c.fillRect(x - 4, y + h + 3, w + 8, 3);
        if (broken) { c.strokeStyle = 'rgba(230,245,245,0.75)'; c.lineWidth = 0.9; const px = x + 6 + r() * (w - 12), py = y + 6 + r() * (h - 12); for (let k = 0; k < 6; k++) { const a = k * 1.05 + r(); c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(a) * (8 + r() * 12), py + Math.sin(a) * (8 + r() * 12)); c.stroke(); } c.fillStyle = '#1b262c'; c.beginPath(); c.moveTo(x + w * 0.55, y); c.lineTo(x + w, y); c.lineTo(x + w, y + 12); c.lineTo(x + w * 0.8, y + 7); c.lineTo(x + w * 0.65, y + 13); c.closePath(); c.fill(); }
      };
      const kinds = ['', 'bed', '', 'chair', '', 'bed'];
      for (let i = 0; i < 5; i++) { for (let j = 0; j < 2; j++) { win(62 + i * 46, 275 + j * 70, 30, 40, kinds[(i + j * 2) % 6], (i * 2 + j) % 3 === 0); win(692 + i * 46, 275 + j * 70, 30, 40, kinds[(i * 2 + j + 1) % 6], (i + j * 3) % 3 === 1); } }
      for (let j = 0; j < 2; j++) for (let i = 0; i < 9; i++) { win(266 + i * 46, 205 + j * 60, 30, 40, kinds[(i + j) % 6], (i + j * 2) % 3 === 1); }
      // cut-away: lower hall with damaged reception desk, cabinets, stretcher; and corridors with flickering lights
      const HX0 = 262, HX1 = 698, HY0 = 330, HY1 = 492;
      c.save(); c.beginPath(); c.moveTo(HX0, HY0); for (let x = HX0; x < HX1; x += 36) c.lineTo(x + 18, HY0 + ((x / 36) % 2 ? 7 : -3)); c.lineTo(HX1, HY0); c.lineTo(HX1, HY1); c.lineTo(HX0, HY1); c.closePath(); c.clip();
      c.fillStyle = lin(c, 0, HY0, 0, HY1, [[0, '#7d8e8a'], [1, '#5f706d']]); c.fillRect(HX0, HY0 - 8, HX1 - HX0, 180);
      c.fillStyle = 'rgba(0,0,0,0.12)'; for (let x = HX0; x < HX1; x += 58) c.fillRect(x, HY0, 2, 160);
      c.fillStyle = '#4b5a58'; c.fillRect(HX0, 480, HX1 - HX0, 12); c.fillStyle = '#9db0a9'; c.fillRect(HX0, 476, HX1 - HX0, 4);
      // medical cabinets + shelves
      const cab = (x, y, w, h) => { c.fillStyle = '#8fa6a1'; c.fillRect(x, y, w, h); c.strokeStyle = '#43524f'; c.lineWidth = 1.2; c.strokeRect(x, y, w, h); c.beginPath(); c.moveTo(x + w / 2, y); c.lineTo(x + w / 2, y + h); c.stroke(); for (let k = 1; k < 4; k++) { c.beginPath(); c.moveTo(x, y + k * h / 4); c.lineTo(x + w, y + k * h / 4); c.stroke(); } c.fillStyle = 'rgba(210,235,240,0.35)'; c.fillRect(x + 2, y + 3, w / 2 - 3, h / 4 - 4); c.fillStyle = '#6d7d7a'; c.fillRect(x + w / 2 - 3, y + h / 2 - 3, 2, 6); };
      cab(284, 372, 46, 104); cab(668 - 46, 372, 46, 104);
      c.fillStyle = '#5b6b68'; c.fillRect(342, 396, 62, 3); c.fillRect(342, 420, 62, 3); c.fillRect(556, 396, 62, 3); c.fillRect(556, 420, 62, 3);
      [[348, 388], [364, 390], [384, 386], [352, 412], [392, 414], [562, 388], [584, 390], [602, 387], [570, 412]].forEach(([x, y], i) => { c.fillStyle = ['#a9c4ba', '#c8d4d0', '#8fa9b8'][i % 3]; c.fillRect(x, y, 8, 10); });
      // damaged reception desk (scenery)
      c.fillStyle = lin(c, 0, 440, 0, 480, [[0, '#a7b5b1'], [1, '#6d7e7a']]); c.fillRect(400, 440, 160, 40); c.fillStyle = '#c9d6d2'; c.fillRect(396, 434, 168, 8); c.strokeStyle = '#3f4f4c'; c.lineWidth = 1.2; c.strokeRect(400, 440, 160, 40);
      c.fillStyle = '#4b5a57'; c.beginPath(); c.moveTo(470, 440); c.lineTo(500, 440); c.lineTo(488, 466); c.lineTo(476, 458); c.closePath(); c.fill();
      c.fillStyle = '#6e8a82'; c.font = 'bold 8px Arial'; c.fillText('RECEPTION', 412, 462);
      c.fillStyle = '#313b3b'; c.fillRect(512, 420, 30, 20); c.fillStyle = '#4a6a6a'; c.fillRect(515, 423, 24, 14); c.strokeStyle = '#a8bcb8'; c.beginPath(); c.moveTo(518, 424); c.lineTo(530, 436); c.stroke();   // dead monitor
      // stretcher + wheelchair
      c.fillStyle = '#c4d0cd'; c.fillRect(312, 452, 52, 6); c.strokeStyle = '#2f3a39'; c.lineWidth = 2; c.beginPath(); c.moveTo(318, 458); c.lineTo(318, 474); c.moveTo(358, 458); c.lineTo(358, 474); c.stroke(); ell(c, 318, 476, 4, 4, '#222'); ell(c, 358, 476, 4, 4, '#222');
      c.strokeStyle = '#26302f'; c.lineWidth = 1.8; c.beginPath(); c.arc(612, 466, 11, 0, 6.2832); c.stroke(); c.beginPath(); c.moveTo(602, 440); c.lineTo(602, 460); c.lineTo(626, 460); c.stroke(); c.beginPath(); c.moveTo(626, 460); c.lineTo(630, 472); c.stroke();
      c.restore();
      c.strokeStyle = 'rgba(30,44,42,0.7)'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(HX0, HY0); for (let x = HX0; x < HX1; x += 36) c.lineTo(x + 18, HY0 + ((x / 36) % 2 ? 7 : -3)); c.lineTo(HX1, HY0); c.stroke();
      // corridor strips with ceiling light fixtures (the glow sprites flicker on top of them)
      [[330, 342], [480, 342], [630, 342]].forEach(([x, y]) => { c.fillStyle = '#d7e3df'; rr(c, x - 20, y - 4, 40, 8, 2); c.fill(); c.strokeStyle = '#586b67'; c.stroke(); });
      // entrance canopy + doors
      c.fillStyle = '#7d8e8b'; c.fillRect(430, 392, 100, 8); c.fillStyle = '#4b5a58'; c.fillRect(436, 400, 4, 92); c.fillRect(520, 400, 4, 92);
      // overgrown plants around the building
      const plant = (x, by, s) => { for (let i = 0; i < 9; i++) { const a = -1.2 + i * 0.3 + (r() - 0.5) * 0.2, len = (26 + r() * 22) * s; c.strokeStyle = ['#4c7a52', '#5c8a5c', '#3e6a48'][i % 3]; c.lineWidth = 3.4 * s; c.beginPath(); c.moveTo(x, by); c.quadraticCurveTo(x + Math.sin(a) * len * 0.5, by - len * 0.7, x + Math.sin(a) * len, by - len * 0.9 + Math.abs(a) * 10); c.stroke(); } };
      const ivy = (x, y0, h, w) => { for (let i = 0; i < 24; i++) ell(c, x + (r() - 0.5) * w, y0 + r() * h, 6 + r() * 7, 5 + r() * 5, ['#4c7a52', '#5c8a5c', '#3e6a48'][i % 3]); };
      ivy(46, 360, 130, 18); ivy(914, 340, 150, 18); ivy(258, 300, 150, 12); ivy(702, 260, 190, 12);
      [30, 90, 238, 330, 640, 722, 870, 930].forEach((x, i) => plant(x, 497, 0.8 + (i % 3) * 0.25));
      haze(0.12);
    });
    xFore(sc, 'hosFore', 'hospital', {
      ground(c) {
        const r = natRng(21); c.fillStyle = lin(c, 0, 500, 0, 600, [[0, '#a8b3ae'], [0.08, '#7f8b87'], [1, '#3b4543']]); c.fillRect(-40, 500, 1040, 100);
        c.fillStyle = 'rgba(30,44,42,0.28)'; for (let x = -40; x < 1000; x += 40) c.fillRect(x, 500, 1.5, 100);
        c.strokeStyle = 'rgba(20,30,28,0.35)'; c.lineWidth = 1.2; for (let i = 0; i < 12; i++) { let x = r() * 1000 - 20, y = 504; c.beginPath(); c.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (r() - 0.5) * 22; y += 10 + r() * 14; c.lineTo(x, y); } c.stroke(); }
        c.fillStyle = '#d3dcd7'; c.fillRect(-40, 500, 1040, 3); c.fillStyle = 'rgba(0,0,0,0.16)'; c.fillRect(-40, 503, 1040, 2);
        c.fillStyle = '#b9c8c2'; for (let x = -40; x < 1000; x += 24) c.fillRect(x + 4, 505, 14, 2);
        c.fillStyle = '#5f8a62'; for (let x = -40; x < 1000; x += 7 + r() * 16) { if (r() < 0.35) { const h = 3 + r() * 5; c.beginPath(); c.moveTo(x, 501); c.lineTo(x + 1.6, 501 - h); c.lineTo(x + 3.4, 501); c.fill(); } }
      },
      solid(c, s, below) {
        const [l, t, w, h, kind, st] = s, r = natRng(l * 5 + t);
        const edge = () => { c.strokeStyle = 'rgba(28,40,38,0.75)'; c.lineWidth = 1.1; c.strokeRect(l, t, w, h); };
        if (kind === 'plat') {                                                                                          // corridor walkway: floor slab with tile line + railing remnants
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#c9d6d1'], [0.5, '#a3b3ae'], [1, '#65736f']]); c.fillRect(l, t, w, h); edge();
          c.fillStyle = '#7fa79a'; for (let x = l + 2; x < l + w - 6; x += 14) c.fillRect(x, t + 1, 7, 3); c.fillStyle = 'rgba(255,255,255,0.4)'; c.fillRect(l + 1, t, w - 2, 1.5);
          c.strokeStyle = 'rgba(24,36,34,0.5)'; c.lineWidth = 1; for (let i = 0; i < 2; i++) { let x = l + 10 + r() * (w - 20), y = t + 3; c.beginPath(); c.moveTo(x, y); c.lineTo(x + (r() - 0.5) * 10, y + h * 0.5); c.lineTo(x + (r() - 0.5) * 12, t + h); c.stroke(); }
          if (st === 'broken') { c.fillStyle = '#1e2b2a'; c.beginPath(); c.moveTo(l + w - 16, t + h); c.lineTo(l + w - 10, t + 6); c.lineTo(l + w - 4, t + h); c.fill(); c.strokeStyle = '#6d4a36'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(l + 6, t + h); c.lineTo(l + 4, t + h + 9); c.moveTo(l + 20, t + h); c.lineTo(l + 23, t + h + 7); c.stroke(); }
          if (st === 'floor') { c.fillStyle = '#58706a'; c.fillRect(l, t + h, w, 3); }
          c.strokeStyle = '#6e7e7a'; c.lineWidth = 1.2; for (let x = l + 8; x < l + w - 6; x += 30) { c.beginPath(); c.moveTo(x, t + h); c.lineTo(x, t + h + 5); c.stroke(); }
        } else if (kind === 'ground' && w < 900) {                                                                      // ward floor sections / steps
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#c3d0cb'], [1, '#6a7873']]); c.fillRect(l, t, w, h); edge();
          if (h > 30) { c.fillStyle = '#86a99e'; for (let x = l + 1; x < l + w - 4; x += 14) c.fillRect(x, t + 1, 7, 4); }
          c.fillStyle = 'rgba(255,255,255,0.4)'; c.fillRect(l + 1, t + 5, w - 2, 1.5);
          c.strokeStyle = 'rgba(24,36,34,0.5)'; c.lineWidth = 1.1; c.beginPath(); c.moveTo(l + w * 0.6, t + 6); c.lineTo(l + w * 0.5, t + h * 0.5); c.lineTo(l + w * 0.58, t + h); c.stroke();
        } else if (kind === 'bunker') {                                                                                 // reception counter (cover)
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#d2dcd8'], [0.25, '#aebdb8'], [1, '#6d7d78']]); c.fillRect(l, t, w, h); edge();
          c.fillStyle = '#e6eeea'; c.fillRect(l - 2, t - 1, w + 4, 6); c.strokeStyle = 'rgba(28,40,38,0.75)'; c.strokeRect(l - 2, t - 1, w + 4, 6);
          c.fillStyle = 'rgba(60,84,78,0.35)'; for (let x = l + 12; x < l + w - 8; x += 22) c.fillRect(x, t + 10, 12, h - 16);
          c.fillStyle = '#4e5e5a'; c.beginPath(); c.moveTo(l + w * 0.55, t + 5); c.lineTo(l + w * 0.68, t + 5); c.lineTo(l + w * 0.62, t + 26); c.lineTo(l + w * 0.57, t + 20); c.closePath(); c.fill();
          c.fillStyle = '#7ea99b'; c.font = 'bold 8px Arial'; c.fillText('INFO', l + 8, t + h - 6);
        } else if (kind === 'crate' && st === 'bags') {                                                                 // fallen ceiling tiles / debris
          c.beginPath(); c.moveTo(l, t + h); c.lineTo(l + 5, t + h * 0.55); c.lineTo(l + w * 0.3, t + 2); c.lineTo(l + w * 0.7, t); c.lineTo(l + w - 4, t + h * 0.5); c.lineTo(l + w, t + h); c.closePath(); c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#cfd9d5'], [1, '#8a9a95']]); c.fill(); c.strokeStyle = 'rgba(28,40,38,0.7)'; c.lineWidth = 1; c.stroke();
          c.strokeStyle = 'rgba(28,40,38,0.35)'; for (let i = 1; i < 4; i++) { c.beginPath(); c.moveTo(l + i * w / 4, t + 4); c.lineTo(l + i * w / 4 - 3, t + h); c.stroke(); }
        } else if (kind === 'crate') {                                                                                  // medical supply box
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#d9e3df'], [1, '#98aaa5']]); c.fillRect(l, t, w, h); edge(); c.fillStyle = '#6aa08f'; c.fillRect(l + w / 2 - 3, t + 8, 6, h - 16); c.fillRect(l + 8, t + h / 2 - 3, w - 16, 6); c.fillStyle = '#e8f0ed'; c.fillRect(l + w / 2 - 1.5, t + 10, 3, h - 20); c.fillRect(l + 10, t + h / 2 - 1.5, w - 20, 3);
        }
      }
    });
  }
  function hospitalFx(sc) {
    xkit(sc).mote('hosDust', '215,235,230'); xDust(sc, 'hosDust', 12, 40, 920, 110, 480, 0.55);
    HOS_CURT.forEach(([x, y], i) => { const k = sc.add.image(x + 15, y + 2, 'hosCurtain').setOrigin(0.5, 0).setDepth(-6.9).setScale(1.0, 0.9); sc.tweens.add({ targets: k, angle: { from: -2.5, to: 4 }, scaleX: { from: 0.95, to: 1.25 }, duration: 1900 + i * 260, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' }); });
    HOS_LIGHTS.forEach(([x, y], i) => {                                                                              // flickering ceiling lights
      const g = sc.add.image(x, y + 2, 'hosGlow').setDepth(-6.8).setAlpha(0.7).setScale(i % 2 ? 1.3 : 1.7, 1.2);
      const flick = () => sc.tweens.add({ targets: g, alpha: { from: 0.75, to: 0.12 }, duration: 60, yoyo: true, repeat: Phaser.Math.Between(1, 4), repeatDelay: Phaser.Math.Between(40, 140), hold: 40, onComplete: () => sc.time.delayedCall(Phaser.Math.Between(900, 4200) + i * 300, flick) });
      sc.time.delayedCall(Phaser.Math.Between(300, 3000) + i * 400, flick);
    });
  }
  function drawHospitalBackground(sc) {
    hospitalTextures(sc);
    sc.add.image(-1100, -500, 'hosSky').setOrigin(0, 0).setDisplaySize(3200, 1100).setDepth(-10);
    sc.add.image(-40, 0, 'hosBack').setOrigin(0, 0).setScale(1 / XK).setDepth(-7);
    xFrame(sc, 'hosWall', 0x2a3634, 0x1f2827);
  }
  // =====================  ABANDONED FACTORY artwork  =====================
  // Rusty orange / dark grey / faded yellow / industrial brown. Back layer: smoggy sky, far skyline, a huge sawtooth-roof factory with chimneys,
  // pipes, broken windows, gantry chains, containers, barrels, warning signs. Steam puffs and sparks are tiny decorative sprites on timers.
  const FAC_STEAM = [[158, 398], [800, 372], [486, 340]];                                                  // pipe vents [x, y]
  const FAC_SPARK = [[318, 444], [642, 444], [480, 232]];                                                  // damaged background machinery [x, y]
  const FAC_SMOKE = [[120, 34], [840, 34]];                                                                // chimney tops
  function factoryTextures(sc) {
    const { tm, mk, lin, rr, ell } = xkit(sc); if (tm.exists('facFore')) return;
    mk('facSky', 4, 1100, (c) => { c.fillStyle = lin(c, 0, 0, 0, 1100, [[0, '#4f4540'], [0.3, '#8b6a52'], [0.5, '#c58f5e'], [0.7, '#dcae7c'], [1, '#e8c496']]); c.fillRect(0, 0, 4, 1100); });
    mk('facPuff', 32, 32, (c) => { const g = c.createRadialGradient(16, 16, 0, 16, 16, 16); g.addColorStop(0, 'rgba(235,232,225,0.85)'); g.addColorStop(1, 'rgba(235,232,225,0)'); c.fillStyle = g; c.fillRect(0, 0, 32, 32); });
    mk('facSmoke', 32, 32, (c) => { const g = c.createRadialGradient(16, 16, 0, 16, 16, 16); g.addColorStop(0, 'rgba(84,76,70,0.8)'); g.addColorStop(1, 'rgba(84,76,70,0)'); c.fillStyle = g; c.fillRect(0, 0, 32, 32); });
    mk('facSpark', 6, 6, (c) => { const g = c.createRadialGradient(3, 3, 0, 3, 3, 3); g.addColorStop(0, 'rgba(255,240,170,1)'); g.addColorStop(0.5, 'rgba(255,160,50,0.9)'); g.addColorStop(1, 'rgba(255,120,30,0)'); c.fillStyle = g; c.fillRect(0, 0, 6, 6); });
    mk('facWall', 256, 256, (c) => {
      c.fillStyle = '#5a4d44'; c.fillRect(0, 0, 256, 256); for (let y = 0; y < 256; y += 32) { c.fillStyle = y % 64 ? '#615349' : '#554a41'; c.fillRect(0, y, 256, 32); c.fillStyle = 'rgba(0,0,0,0.3)'; c.fillRect(0, y, 256, 2); for (let x = 12; x < 256; x += 64) { c.fillStyle = '#8c8176'; c.beginPath(); c.arc(x, y + 6, 1.6, 0, 6.2832); c.fill(); } }
      c.fillStyle = 'rgba(160,80,30,0.28)'; for (let i = 0; i < 9; i++) { c.beginPath(); c.ellipse((i * 71) % 256, (i * 47) % 256, 24, 36, 0, 0, 6.2832); c.fill(); }
    });
    mk('facBack', 1040 * XK, 540 * XK, (c) => {
      c.setTransform(XK, 0, 0, XK, 40 * XK, 0); const r = natRng(777);
      const haze = (a) => { c.save(); c.globalCompositeOperation = 'source-atop'; c.fillStyle = 'rgba(214,166,120,' + a + ')'; c.fillRect(-40, 0, 1040, 540); c.restore(); };
      // far skyline: sawtooth sheds + chimneys
      c.fillStyle = '#8c6a55'; c.beginPath(); c.moveTo(-40, 490); for (let x = -40; x < 1000; x += 48) { const h = 80 + r() * 50; c.lineTo(x, 490 - h); c.lineTo(x + 24, 490 - h - 26); c.lineTo(x + 24, 490 - h); } c.lineTo(1000, 490); c.closePath(); c.fill();
      [60, 250, 700, 900].forEach((x, i) => { c.fillStyle = '#7d5d4a'; c.fillRect(x, 200 - i % 2 * 30, 14, 290); c.fillStyle = '#6e5040'; c.fillRect(x - 2, 198 - i % 2 * 30, 18, 6); });
      haze(0.35);
      const BASE = 492, BX = 60, BW = 840;
      // sawtooth roof
      c.fillStyle = '#54484a'; c.beginPath(); c.moveTo(BX, 176); for (let x = BX; x < BX + BW; x += 70) { c.lineTo(x, 176); c.lineTo(x + 70, 130); c.lineTo(x + 70, 176); } c.lineTo(BX + BW, 176); c.closePath(); c.fill();
      c.fillStyle = '#7d7064'; for (let x = BX; x < BX + BW; x += 70) { c.beginPath(); c.moveTo(x + 8, 172); c.lineTo(x + 64, 136); c.lineTo(x + 64, 172); c.closePath(); c.fill(); }
      c.fillStyle = 'rgba(190,150,70,0.5)'; for (let x = BX; x < BX + BW; x += 70) c.fillRect(x + 14, 160, 40, 2);
      // main wall
      c.fillStyle = lin(c, 0, 176, 0, BASE, [[0, '#6c5c52'], [1, '#4c4039']]); c.fillRect(BX, 176, BW, BASE - 176); c.fillStyle = '#3b332e'; c.fillRect(BX, 176, BW, 5);
      for (let x = BX; x < BX + BW; x += 84) { c.fillStyle = '#524640'; c.fillRect(x, 176, 8, BASE - 176); c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(x, 176, 2, BASE - 176); }
      c.fillStyle = 'rgba(150,80,40,0.28)'; for (let i = 0; i < 12; i++) { c.beginPath(); c.ellipse(BX + r() * BW, 200 + r() * 260, 10 + r() * 24, 16 + r() * 36, 0, 0, 6.2832); c.fill(); }   // rust streaks
      // broken factory windows (two rows)
      const fwin = (x, y, w, h, broken) => {
        c.fillStyle = '#322b27'; c.fillRect(x - 3, y - 3, w + 6, h + 6); c.fillStyle = lin(c, 0, y, 0, y + h, [[0, '#8a7458'], [1, '#4d443b']]); c.fillRect(x, y, w, h);
        c.strokeStyle = '#2a2420'; c.lineWidth = 1.4; for (let k = 1; k < 4; k++) { c.beginPath(); c.moveTo(x + k * w / 4, y); c.lineTo(x + k * w / 4, y + h); c.stroke(); } for (let k = 1; k < 3; k++) { c.beginPath(); c.moveTo(x, y + k * h / 3); c.lineTo(x + w, y + k * h / 3); c.stroke(); }
        if (broken) { c.fillStyle = '#1b1612'; c.beginPath(); c.moveTo(x + w * 0.2, y + h * 0.1); c.lineTo(x + w * 0.55, y + h * 0.05); c.lineTo(x + w * 0.5, y + h * 0.55); c.lineTo(x + w * 0.28, y + h * 0.7); c.closePath(); c.fill(); c.strokeStyle = 'rgba(235,225,200,0.6)'; c.lineWidth = 0.8; c.beginPath(); c.moveTo(x + w * 0.55, y + h * 0.05); c.lineTo(x + w * 0.7, y + h * 0.4); c.moveTo(x + w * 0.5, y + h * 0.55); c.lineTo(x + w * 0.8, y + h * 0.8); c.stroke(); }
        c.fillStyle = '#6a5d52'; c.fillRect(x - 4, y + h + 3, w + 8, 3);
      };
      for (let i = 0; i < 9; i++) { fwin(BX + 24 + i * 92, 206, 56, 36, i % 3 === 1); }
      for (let i = 0; i < 9; i++) { if (i === 4) continue; fwin(BX + 24 + i * 92, 276, 56, 36, i % 4 === 0); }
      // big pipes along the wall (horizontal runs + verticals, flanges, valves)
      const pipe = (x0, y0, x1, y1, w, col) => { c.strokeStyle = '#2b2420'; c.lineWidth = w + 3; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); c.strokeStyle = 'rgba(255,230,190,0.25)'; c.lineWidth = w * 0.25; c.beginPath(); c.moveTo(x0, y0 - w * 0.25); c.lineTo(x1, y1 - w * 0.25); c.stroke(); };
      pipe(BX, 350, 420, 350, 10, '#8f5a36'); pipe(540, 350, BX + BW, 350, 10, '#8f5a36'); pipe(BX, 372, 300, 372, 6, '#7c7468'); pipe(660, 372, BX + BW, 372, 6, '#7c7468');
      pipe(200, 350, 200, 492, 8, '#7c7468'); pipe(760, 350, 760, 492, 8, '#7c7468'); pipe(420, 350, 420, 300, 9, '#8f5a36'); pipe(540, 350, 540, 300, 9, '#8f5a36'); pipe(420, 300, 540, 300, 9, '#8f5a36');
      [[130, 350], [330, 350], [600, 350], [830, 350], [200, 430], [760, 430]].forEach(([x, y]) => { c.fillStyle = '#4a4038'; c.fillRect(x - 3, y - 9, 6, 18); c.fillStyle = '#b8932f'; c.beginPath(); c.arc(x, y - 12, 5, 0, 6.2832); c.fill(); c.strokeStyle = '#2b2420'; c.lineWidth = 1; c.stroke(); });
      // gantry crane rail with hanging chains + hook
      c.fillStyle = '#3d352f'; c.fillRect(BX, 186, BW, 6); c.strokeStyle = '#2b2420'; c.lineWidth = 1; for (let x = BX; x < BX + BW; x += 24) { c.beginPath(); c.moveTo(x, 192); c.lineTo(x + 12, 186); c.lineTo(x + 24, 192); c.stroke(); }
      const chain = (x, y0, len) => { c.strokeStyle = '#2b2420'; c.lineWidth = 2.2; for (let y = y0; y < y0 + len; y += 6) { c.beginPath(); c.ellipse(x, y + 2.5, 1.8, 3, 0, 0, 6.2832); c.stroke(); } };
      chain(250, 192, 70); chain(330, 192, 40); chain(630, 192, 56); chain(710, 192, 84); chain(480, 192, 36);
      c.fillStyle = '#7c6a3c'; rr(c, 468, 228, 24, 14, 3); c.fill(); c.strokeStyle = '#2b2420'; c.lineWidth = 1.2; c.stroke(); c.beginPath(); c.arc(480, 252, 6, 0.3, 4.4); c.stroke();
      // chimneys (faded stripes)
      [120, 840].forEach((x) => { c.fillStyle = lin(c, x - 17, 0, x + 17, 0, [[0, '#a2705a'], [0.5, '#8a5a46'], [1, '#5d3d30']]); c.beginPath(); c.moveTo(x - 17, 176); c.lineTo(x - 13, 40); c.lineTo(x + 13, 40); c.lineTo(x + 17, 176); c.closePath(); c.fill(); c.strokeStyle = '#2b2420'; c.lineWidth = 1.2; c.stroke(); c.fillStyle = 'rgba(214,190,150,0.55)'; c.fillRect(x - 15, 64, 30, 12); c.fillRect(x - 16, 96, 32, 12); c.fillStyle = '#2f2823'; c.fillRect(x - 15, 36, 30, 6); });
      // central loading door with hazard stripes + warning signs
      c.fillStyle = '#322b27'; c.fillRect(416, 380, 128, 112); c.fillStyle = '#5b5148'; c.fillRect(422, 386, 116, 106); c.strokeStyle = '#2b2420'; c.lineWidth = 1.2; for (let y = 392; y < 492; y += 14) { c.beginPath(); c.moveTo(422, y); c.lineTo(538, y); c.stroke(); }
      c.save(); c.beginPath(); c.rect(416, 372, 128, 8); c.clip(); c.fillStyle = '#b8932f'; c.fillRect(416, 372, 128, 8); c.fillStyle = '#2b2420'; for (let x = 410; x < 550; x += 16) { c.beginPath(); c.moveTo(x, 380); c.lineTo(x + 8, 380); c.lineTo(x + 16, 372); c.lineTo(x + 8, 372); c.fill(); } c.restore();
      const sign = (x, y, s) => { c.save(); c.translate(x, y); c.rotate(0.785); c.fillStyle = '#c9a63a'; c.fillRect(-9 * s, -9 * s, 18 * s, 18 * s); c.strokeStyle = '#2b2420'; c.lineWidth = 1.4; c.strokeRect(-9 * s, -9 * s, 18 * s, 18 * s); c.restore(); c.fillStyle = '#2b2420'; c.fillRect(x - 1.2 * s, y - 6 * s, 2.4 * s, 8 * s); c.beginPath(); c.arc(x, y + 5 * s, 1.5 * s, 0, 6.2832); c.fill(); };
      sign(380, 322, 1); sign(580, 322, 1); sign(270, 440, 1.2); sign(690, 440, 1.2); sign(100, 300, 1);
      c.fillStyle = '#c9a63a'; c.fillRect(436, 352, 88, 14); c.fillStyle = '#2b2420'; c.font = 'bold 10px Arial'; c.textAlign = 'center'; c.fillText('DANGER  KEEP OUT', 480, 363); c.textAlign = 'left';
      // storage containers + barrels at both sides
      const cont = (x, by, col, col2) => { c.fillStyle = col; c.fillRect(x, by - 34, 80, 34); c.strokeStyle = '#2b2420'; c.lineWidth = 1.2; c.strokeRect(x, by - 34, 80, 34); c.strokeStyle = col2; c.lineWidth = 1.6; for (let k = 6; k < 80; k += 8) { c.beginPath(); c.moveTo(x + k, by - 32); c.lineTo(x + k, by - 2); c.stroke(); } c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x, by - 4, 80, 4); };
      cont(8, 492, '#9a4f2c', '#7b3a1f'); cont(12, 458, '#a89049', '#8a7437'); cont(872, 492, '#566a6e', '#3f5256'); cont(868, 458, '#9a4f2c', '#7b3a1f');
      const barrel = (x, by, col) => { c.fillStyle = col; rr(c, x - 9, by - 26, 18, 26, 3); c.fill(); c.strokeStyle = '#2b2420'; c.lineWidth = 1.1; c.stroke(); c.strokeStyle = 'rgba(0,0,0,0.4)'; c.beginPath(); c.moveTo(x - 9, by - 18); c.lineTo(x + 9, by - 18); c.moveTo(x - 9, by - 8); c.lineTo(x + 9, by - 8); c.stroke(); c.fillStyle = 'rgba(255,230,190,0.25)'; c.fillRect(x - 6, by - 24, 3, 22); };
      [100, 118, 108].forEach((x, i) => barrel(x, i === 2 ? 466 : 492, ['#8a4a2a', '#7a7468', '#a28a3c'][i])); [860, 842, 852].forEach((x, i) => barrel(x, i === 2 ? 466 : 492, ['#7a7468', '#8a4a2a', '#a28a3c'][i]));
      // background conveyors (inclined) with rollers
      const conv = (x0, y0, x1, y1) => { c.strokeStyle = '#2b2420'; c.lineWidth = 11; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); c.strokeStyle = '#5b5148'; c.lineWidth = 7; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); c.strokeStyle = '#33291f'; c.lineWidth = 1; const n = 14; for (let k = 1; k < n; k++) { const t = k / n; c.beginPath(); c.arc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 3, 0, 6.2832); c.stroke(); } c.strokeStyle = '#2b2420'; c.lineWidth = 2; [0.1, 0.5, 0.9].forEach((t) => { c.beginPath(); c.moveTo(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + 4); c.lineTo(x0 + (x1 - x0) * t, 492); c.stroke(); }); };
      conv(330, 478, 420, 400); conv(630, 478, 540, 400);
      for (let i = 0; i < 4; i++) { c.fillStyle = '#7c5a3e'; c.fillRect(350 + i * 20, 456 - i * 18, 12, 10); c.fillRect(598 - i * 20, 456 - i * 18, 12, 10); }
      haze(0.10);
    });
    xFore(sc, 'facFore', 'factory', {
      ground(c) {
        const r = natRng(31); c.fillStyle = lin(c, 0, 500, 0, 600, [[0, '#8f8a82'], [0.08, '#6a655e'], [1, '#2f2b27']]); c.fillRect(-40, 500, 1040, 100);
        c.strokeStyle = 'rgba(20,16,12,0.4)'; c.lineWidth = 1.2; for (let i = 0; i < 12; i++) { let x = r() * 1000 - 20, y = 504; c.beginPath(); c.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (r() - 0.5) * 22; y += 10 + r() * 14; c.lineTo(x, y); } c.stroke(); }
        c.fillStyle = '#b5b0a6'; c.fillRect(-40, 500, 1040, 3); c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(-40, 503, 1040, 2);
        c.save(); c.beginPath(); c.rect(-40, 505, 1040, 6); c.clip(); c.fillStyle = '#b8932f'; c.fillRect(-40, 505, 1040, 6); c.fillStyle = '#2b2420'; for (let x = -50; x < 1000; x += 22) { c.beginPath(); c.moveTo(x, 511); c.lineTo(x + 8, 511); c.lineTo(x + 16, 505); c.lineTo(x + 8, 505); c.fill(); } c.restore();
        [[200, 40], [740, 36]].forEach(([x, w]) => { c.fillStyle = 'rgba(20,16,12,0.45)'; c.beginPath(); c.ellipse(x, 501, w, 2.4, 0, 0, 6.2832); c.fill(); c.fillStyle = 'rgba(130,160,200,0.35)'; c.beginPath(); c.ellipse(x - 6, 500.6, w * 0.5, 1.4, 0, 0, 6.2832); c.fill(); });
      },
      solid(c, s, below) {
        const [l, t, w, h, kind, st] = s, r = natRng(l * 3 + t * 5);
        const edge = (col) => { c.strokeStyle = col || 'rgba(24,18,12,0.8)'; c.lineWidth = 1.1; c.strokeRect(l, t, w, h); };
        const rivets = (y) => { c.fillStyle = 'rgba(255,230,190,0.55)'; for (let x = l + 7; x < l + w - 3; x += 14) { c.beginPath(); c.arc(x, y, 1.1, 0, 6.2832); c.fill(); } };
        const post = (px, y0, y1) => { c.save(); c.globalAlpha = 0.65; c.fillStyle = lin(c, px - 2.5, 0, px + 2.5, 0, [[0, '#8a7a68'], [0.6, '#5f5348'], [1, '#3e342c']]); c.fillRect(px - 2.5, y0, 5, y1 - y0); c.fillStyle = '#6a5f54'; c.fillRect(px - 5, y1 - 3, 10, 3); c.restore(); };
        if (kind === 'plat') {
          if (st === 'steel' || st === 'catwalk') { [l + 12, l + w - 12].forEach((px) => { const yb = below(px, t + h, s); post(px, t + h, yb); });
            c.save(); c.globalAlpha = 0.6; c.strokeStyle = '#4d4238'; c.lineWidth = 2; c.beginPath(); for (let x = l + 12; x < l + w - 22; x += 22) { c.moveTo(x, t + h); c.lineTo(x + 11, t + h + 9); c.lineTo(x + 22, t + h); } c.stroke(); c.restore(); }
          if (st === 'belt') { [l + 16, l + w - 16].forEach((px) => { const yb = below(px, t + h, s); post(px, t + h, yb); }); }
          if (st === 'belt') {                                                                                          // broken conveyor section: belt + rollers
            c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#4a4540'], [1, '#2a2622']]); c.fillRect(l, t, w, h); edge(); c.fillStyle = '#6b6258'; c.fillRect(l, t, w, 2);
            c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 1.4; for (let x = l + 8; x < l + w - 4; x += 12) { c.beginPath(); c.moveTo(x, t + 2); c.lineTo(x, t + h); c.stroke(); }
            c.fillStyle = '#8a8478'; [l + 4, l + w - 4].forEach((rx) => { c.beginPath(); c.arc(rx, t + h / 2 + 1, 6, 0, 6.2832); c.fill(); c.strokeStyle = '#2b2420'; c.stroke(); });
            c.fillStyle = '#9a5428'; c.fillRect(l + w * 0.4, t + 3, 22, 3); c.fillStyle = '#1a1612'; c.beginPath(); c.moveTo(l + w * 0.62, t + h); c.lineTo(l + w * 0.66, t + 5); c.lineTo(l + w * 0.7, t + h); c.fill();
          } else {                                                                                                      // steel grating deck, hazard edge
            c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#a7a198'], [0.3, '#7b756c'], [1, '#403a34']]); c.fillRect(l, t, w, h); edge(); rivets(t + h - 4);
            c.fillStyle = 'rgba(20,16,12,0.45)'; for (let x = l + 3; x < l + w - 4; x += 6) c.fillRect(x, t + 3, 3, 4);
            c.save(); c.beginPath(); c.rect(l, t, w, 2.6); c.clip(); c.fillStyle = '#b8932f'; c.fillRect(l, t, w, 2.6); c.fillStyle = '#2b2420'; for (let x = l - 4; x < l + w; x += 10) c.fillRect(x, t, 4, 2.6); c.restore();
            c.fillStyle = 'rgba(160,80,34,0.45)'; for (let i = 0; i < 3; i++) c.fillRect(l + 8 + r() * (w - 24), t + h - 5, 6 + r() * 10, 3);
            c.strokeStyle = '#2b2420'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(l + w - 22, t + h); c.lineTo(l + w - 20, t + h + 10); c.moveTo(l + 12, t + h); c.lineTo(l + 14, t + h + 8); c.stroke();
          }
        } else if (kind === 'ground' && w < 900) {                                                                      // concrete pad / steps
          c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#b0aba1'], [1, '#625d55']]); c.fillRect(l, t, w, h); edge();
          c.save(); c.beginPath(); c.rect(l, t, w, 3.4); c.clip(); c.fillStyle = '#b8932f'; c.fillRect(l, t, w, 3.4); c.fillStyle = '#2b2420'; for (let x = l - 4; x < l + w; x += 12) c.fillRect(x, t, 5, 3.4); c.restore();
          c.strokeStyle = 'rgba(20,16,12,0.45)'; c.lineWidth = 1.1; c.beginPath(); c.moveTo(l + w * 0.6, t + 6); c.lineTo(l + w * 0.5, t + h * 0.5); c.lineTo(l + w * 0.58, t + h); c.stroke();
          c.fillStyle = 'rgba(160,80,34,0.4)'; c.fillRect(l + 6, t + h - 7, 16, 4);
        } else if (kind === 'bunker') {                                                                                 // machine housing (cover)
          c.fillStyle = lin(c, l, 0, l + w, 0, [[0, '#a6552a'], [0.5, '#8a431f'], [1, '#5f2d14']]); c.fillRect(l, t, w, h); edge('rgba(30,14,6,0.85)'); c.fillStyle = '#c9783f'; c.fillRect(l, t, w, 3);
          c.strokeStyle = 'rgba(30,14,6,0.6)'; c.lineWidth = 1.2; c.strokeRect(l + 8, t + 8, w - 16, h - 16); c.beginPath(); c.moveTo(l + w / 2, t + 8); c.lineTo(l + w / 2, t + h - 8); c.stroke();
          c.fillStyle = '#2b2420'; for (let k = 0; k < 4; k++) c.fillRect(l + 14, t + 14 + k * 6, 22, 2.4); c.fillStyle = '#b8932f'; c.beginPath(); c.moveTo(l + w - 28, t + h - 12); c.lineTo(l + w - 18, t + h - 30); c.lineTo(l + w - 8, t + h - 12); c.closePath(); c.fill(); c.fillStyle = '#2b2420'; c.fillRect(l + w - 19, t + h - 25, 2, 7);
          c.fillStyle = 'rgba(255,230,190,0.5)'; [[l + 4, t + 4], [l + w - 5, t + 4], [l + 4, t + h - 5], [l + w - 5, t + h - 5]].forEach(([x, y]) => { c.beginPath(); c.arc(x, y, 1.2, 0, 6.2832); c.fill(); });
        } else if (kind === 'crate' && st === 'bags') {                                                                 // scrap pile
          c.beginPath(); c.moveTo(l, t + h); c.lineTo(l + 4, t + h * 0.5); c.lineTo(l + w * 0.28, t + 3); c.lineTo(l + w * 0.5, t + h * 0.4); c.lineTo(l + w * 0.72, t); c.lineTo(l + w - 4, t + h * 0.5); c.lineTo(l + w, t + h); c.closePath(); c.fillStyle = lin(c, 0, t, 0, t + h, [[0, '#8a5a3a'], [1, '#4a382a']]); c.fill(); c.strokeStyle = 'rgba(20,12,6,0.8)'; c.lineWidth = 1; c.stroke();
          c.strokeStyle = '#a9a398'; c.lineWidth = 1.6; for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(l + 6 + r() * (w - 12), t + 4 + r() * 8); c.lineTo(l + 6 + r() * (w - 12), t + h - 3); c.stroke(); }
        } else if (kind === 'crate') {                                                                                  // oil drum
          c.fillStyle = lin(c, l, 0, l + w, 0, [[0, '#7b4020'], [0.35, '#b45f2c'], [1, '#5f3017']]); rr(c, l + 2, t, w - 4, h, 4); c.fill(); c.strokeStyle = 'rgba(24,12,6,0.85)'; c.lineWidth = 1.2; c.stroke();
          c.strokeStyle = 'rgba(24,12,6,0.6)'; [t + 8, t + h / 2, t + h - 8].forEach((y) => { c.beginPath(); c.moveTo(l + 2, y); c.lineTo(l + w - 2, y); c.stroke(); });
          c.fillStyle = '#b8932f'; c.fillRect(l + w / 2 - 6, t + h / 2 - 5, 12, 9); c.fillStyle = '#2b2420'; c.fillRect(l + w / 2 - 1, t + h / 2 - 3, 2, 4);
        }
      }
    });
  }
  function factoryFx(sc) {
    xkit(sc).mote('facDust', '230,200,160'); xDust(sc, 'facDust', 10, 40, 920, 110, 480, 0.45);
    FAC_SMOKE.forEach(([x, y], i) => {                                                                              // chimney smoke (a few slow puffs)
      for (let k = 0; k < 4; k++) { const p = sc.add.image(x, y, 'facSmoke').setDepth(-6.95).setAlpha(0).setScale(0.8); sc.tweens.add({ targets: p, y: y - 70, x: x + 34 + i * -68, alpha: { from: 0, to: 0.45 }, scale: { from: 0.8, to: 2.6 }, duration: 7000, delay: k * 1750, repeat: -1, ease: 'Sine.easeOut', onRepeat: () => p.setAlpha(0) }); }
    });
    const steam = (x, y) => { const p = sc.add.image(x, y, 'facPuff').setDepth(-6.5).setAlpha(0.8).setScale(0.5); sc.tweens.add({ targets: p, y: y - Phaser.Math.Between(40, 70), x: x + Phaser.Math.Between(-14, 14), alpha: 0, scale: Phaser.Math.FloatBetween(1.6, 2.4), duration: Phaser.Math.Between(1500, 2400), ease: 'Quad.easeOut', onComplete: () => p.destroy() }); };
    FAC_STEAM.forEach(([x, y], i) => { const burst = () => { const n = Phaser.Math.Between(3, 5); for (let k = 0; k < n; k++) sc.time.delayedCall(k * 160, () => steam(x, y)); sc.time.delayedCall(Phaser.Math.Between(3500, 7500), burst); }; sc.time.delayedCall(Phaser.Math.Between(300, 3500) + i * 500, burst); });
    const spark = (x, y) => { for (let k = 0; k < 6; k++) { const s = sc.add.image(x, y, 'facSpark').setDepth(-6.4).setScale(Phaser.Math.FloatBetween(0.5, 1)); const dx = Phaser.Math.Between(-26, 26); sc.tweens.add({ targets: s, x: x + dx, y: [y - Phaser.Math.Between(8, 22), y + Phaser.Math.Between(10, 26)], alpha: 0, duration: Phaser.Math.Between(380, 700), ease: 'Quad.easeOut', onComplete: () => s.destroy() }); } };
    FAC_SPARK.forEach(([x, y], i) => { const go = () => { spark(x, y); if (Math.random() < 0.4) sc.time.delayedCall(140, () => spark(x, y)); sc.time.delayedCall(Phaser.Math.Between(2400, 6500), go); }; sc.time.delayedCall(Phaser.Math.Between(600, 4000) + i * 500, go); });
  }
  function drawFactoryBackground(sc) {
    factoryTextures(sc);
    sc.add.image(-1100, -500, 'facSky').setOrigin(0, 0).setDisplaySize(3200, 1100).setDepth(-10);
    sc.add.image(-40, 0, 'facBack').setOrigin(0, 0).setScale(1 / XK).setDepth(-7);
    xFrame(sc, 'facWall', 0x2b221c, 0x1d1713);
  }

  // =====================  LOBBY: underground sci-fi garage showroom  =====================
  // One cached canvas texture (x -480..1440, y -150..700 world units, painted at 1.25x) + a few tiny glow sprites. Lobby only: the arenas never use it.
  function garageTextures(sc) {
    const tm = sc.textures; if (tm.exists('garageBG')) return;
    const GX = -480, GY = -150, GW = 1920, GH = 850, K = 1.25;
    const t = tm.createCanvas('garageBG', GW * K, GH * K), c = t.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round';
    c.setTransform(K, 0, 0, K, -GX * K, -GY * K);
    const X0 = GX, X1 = GX + GW, FL = 468;                                       // floor line
    const lin = (x0, y0, x1, y1, st) => { const g = c.createLinearGradient(x0, y0, x1, y1); st.forEach(([o, col]) => g.addColorStop(o, col)); return g; };
    const glow = (x, y, r, col, a) => { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col.replace('A', a)); g.addColorStop(1, col.replace('A', 0)); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); };
    const rr = (x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath(); };
    const hazard = (x, y, w, h) => { c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.fillStyle = '#e8a021'; c.fillRect(x, y, w, h); c.fillStyle = '#10142a'; for (let i = -h; i < w + h; i += 16) { c.beginPath(); c.moveTo(x + i, y + h); c.lineTo(x + i + 8, y + h); c.lineTo(x + i + 8 + h, y); c.lineTo(x + i + h, y); c.fill(); } c.restore(); };
    const NEON = ['#27e8ff', '#ff8a1f', '#b36bff', '#3d8bff'];
    // ---- weapon props: realistic-looking, shaded vector firearms (non-functional display models), drawn centred on (0,0) ----
    const prop = (kind, x, y, s, acc) => {
      c.save(); c.translate(x, y); c.scale(s, s); c.lineWidth = 1.3; c.strokeStyle = '#04071a'; c.lineJoin = 'round';
      const vg = (y0, y1, a, b2, m) => { const g = c.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, a); if (m) g.addColorStop(0.45, m); g.addColorStop(1, b2); return g; };
      const METAL = (y0, y1) => vg(y0, y1, '#9aa3b8', '#262c3c', '#5b6479'), DARK = (y0, y1) => vg(y0, y1, '#4a5166', '#12151f', '#262b3a'), POLY = (y0, y1) => vg(y0, y1, '#3a4152', '#0e1018', '#1d212c'), WOOD = (y0, y1) => vg(y0, y1, '#b9783f', '#4b2a12', '#8a5329');
      const M = (px, py, w, h, r, fill) => { rr(px, py, w, h, r); c.fillStyle = fill || METAL(py, py + h); c.fill(); c.stroke(); c.fillStyle = 'rgba(255,255,255,0.30)'; c.fillRect(px + r, py + 1, Math.max(0, w - r * 2), 1.2); };
      const P = (pts, fill) => { c.beginPath(); pts.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py))); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke(); };
      const dots = (x0, y0, x1, y1, st) => { c.fillStyle = 'rgba(255,255,255,0.14)'; for (let px = x0; px < x1; px += st) for (let py = y0; py < y1; py += st) c.fillRect(px, py, 1, 1); };
      const slits = (x0, x1, y0, y1, n) => { c.fillStyle = '#05081a'; for (let i = 0; i < n; i++) c.fillRect(x0 + (x1 - x0) * i / n + 1, y0, 1.6, y1 - y0); };
      const guard = (x0, y0, x1, depth) => { c.lineWidth = 2.6; c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(x0, y0 + depth, (x0 + x1) / 2, y0 + depth); c.quadraticCurveTo(x1, y0 + depth, x1, y0); c.stroke(); c.lineWidth = 1.3; };
      const lens = (cx, cy, r) => { c.beginPath(); c.arc(cx, cy, r, 0, 6.2832); c.fillStyle = '#10345a'; c.fill(); c.stroke(); c.beginPath(); c.arc(cx - r * 0.25, cy - r * 0.25, r * 0.4, 0, 6.2832); c.fillStyle = 'rgba(140,235,255,0.9)'; c.fill(); };
      if (kind === 'pistol') {                                                                            // semi-auto pistol
        P([[-27, -2], [-7, -2], [-1, 4], [-6, 23], [-22, 23], [-26, 7]], POLY(-2, 23)); dots(-24, 4, -8, 21, 3);
        M(-23, 21, 17, 3.5, 1.2, METAL(21, 24)); P([[-4, -2], [26, -2], [26, 3], [8, 3], [4, 6], [-4, 6]], DARK(-2, 6)); guard(-3, 4, 9, 7);
        c.fillStyle = METAL(3, 9); c.fillRect(1, 3.5, 2.4, 5); M(-28, -15, 55, 12, 2.5, METAL(-15, -3)); slits(-26, -15, -13, -5, 5);
        c.fillStyle = '#05081a'; c.fillRect(0, -13, 13, 3.6); c.fillStyle = '#7e879c'; c.fillRect(26, -12, 3, 5); M(21, -18, 4, 3.4, 1, METAL(-18, -14)); M(-27, -18, 6, 3.4, 1, METAL(-18, -14));
        c.fillStyle = acc; c.globalAlpha = 0.8; c.fillRect(-18, -3, 12, 1.4); c.globalAlpha = 1;
      } else if (kind === 'rifle') {                                                                      // assault rifle
        P([[-68, -5], [-45, -8], [-45, 9], [-53, 11], [-68, 17]], POLY(-8, 17)); M(-70, -6, 3.5, 24, 1.2, DARK(-6, 18));
        M(-45, -4, 30, 13, 2, DARK(-4, 9)); M(-46, -11, 43, 9, 2, METAL(-11, -2)); c.fillStyle = '#05081a'; c.fillRect(-26, -9, 10, 3.2); M(-48, -12, 6, 3.6, 1, METAL(-12, -8));
        P([[-31, 9], [-22, 9], [-17, 27], [-27, 27]], POLY(9, 27)); dots(-28, 12, -19, 25, 3); guard(-18, 9, -3, 8);
        P([[-14, 9], [-4, 9], [0, 33], [-10, 33]], DARK(9, 33)); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(-12, 12, 1.4, 18);
        M(-5, -10, 48, 15, 2.5, METAL(-10, 5)); slits(0, 38, -6, 1, 9); c.fillStyle = 'rgba(255,255,255,0.25)'; for (let px = -2; px < 42; px += 4) c.fillRect(px, -12, 1.6, 2);
        M(43, -6, 12, 5.4, 1.2, DARK(-6, -1)); M(55, -9, 11, 10, 1.6, METAL(-9, 1)); slits(56, 65, -7, -1, 3); c.fillStyle = METAL(-17, -9); c.fillRect(38, -17, 3, 8); c.strokeRect(38, -17, 3, 8);
        M(-24, -13, 14, 3, 1, DARK(-13, -10)); M(-29, -24, 25, 11, 4, vg(-24, -13, '#3b4256', '#0d1019', '#1c2130')); lens(-29, -18.5, 4.4); c.fillStyle = '#ff3b3b'; c.beginPath(); c.arc(-15, -18.5, 1.6, 0, 6.2832); c.fill();
        c.fillStyle = acc; c.globalAlpha = 0.85; c.fillRect(-44, 0, 22, 1.4); c.globalAlpha = 1;
      } else if (kind === 'shotgun') {                                                                    // pump-action shotgun
        P([[-62, -4], [-37, -8], [-37, 8], [-46, 14], [-62, 20]], WOOD(-8, 20)); c.strokeStyle = 'rgba(40,18,6,0.55)'; c.lineWidth = 0.9; for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(-60 + i * 4, -2 + i * 0.5); c.lineTo(-44 + i * 1.2, 7 + i * 2); c.stroke(); } c.strokeStyle = '#04071a'; c.lineWidth = 1.3;
        M(-64, -5, 3.5, 25, 1.2, DARK(-5, 20)); M(-38, -9, 32, 16, 2.5, METAL(-9, 7)); c.fillStyle = '#05081a'; c.fillRect(-26, -6, 12, 3.4); guard(-24, 7, -5, 8); c.fillStyle = METAL(7, 12); c.fillRect(-16, 8, 2.4, 5);
        M(-6, -8, 70, 5.4, 1.6, METAL(-8, -3)); M(-6, -1, 56, 5, 1.6, METAL(-1, 4)); c.fillStyle = '#d9d2b0'; c.fillRect(60, -12, 2.2, 4); M(58, -9, 7, 8, 1.4, DARK(-9, -1));
        M(6, 0, 30, 11, 3.5, WOOD(0, 11)); c.strokeStyle = 'rgba(30,12,4,0.6)'; c.lineWidth = 1; for (let px = 10; px < 34; px += 3.4) { c.beginPath(); c.moveTo(px, 2); c.lineTo(px, 10); c.stroke(); } c.strokeStyle = '#04071a'; c.lineWidth = 1.3;
        c.fillStyle = acc; c.globalAlpha = 0.8; c.fillRect(-36, -2, 26, 1.4); c.globalAlpha = 1;
      } else if (kind === 'sniper') {                                                                     // bolt-action sniper rifle
        P([[-78, -3], [-52, -7], [-30, -7], [-30, 10], [-47, 12], [-52, 24], [-78, 19]], POLY(-7, 24)); dots(-74, 0, -34, 20, 4); M(-80, -4, 3.5, 25, 1.2, DARK(-4, 21)); M(-72, -9, 22, 4, 1.6, DARK(-9, -5));
        M(-30, -10, 38, 14, 2.5, METAL(-10, 4)); c.fillStyle = '#05081a'; c.fillRect(-14, -7, 14, 3); c.strokeStyle = '#04071a'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(-6, -2); c.lineTo(6, 4); c.stroke(); c.lineWidth = 1.3; lens(8, 5, 3.2);
        P([[-35, 4], [-27, 4], [-24, 22], [-33, 22]], POLY(4, 22)); guard(-26, 4, -8, 8); M(-20, 4, 15, 11, 1.6, DARK(4, 15));
        M(8, -9, 30, 10, 2.5, METAL(-9, 1)); M(8, -6, 66, 4.6, 1.4, METAL(-6, -1)); M(70, -9, 11, 10, 1.6, METAL(-9, 1)); slits(71, 80, -7, -1, 3);
        c.strokeStyle = '#04071a'; c.lineWidth = 2.2; c.beginPath(); c.moveTo(24, 1); c.lineTo(34, 15); c.moveTo(30, 1); c.lineTo(40, 15); c.stroke(); c.lineWidth = 1.3;
        M(-14, -15, 6, 6, 1.4, METAL(-15, -9)); M(18, -15, 6, 6, 1.4, METAL(-15, -9));
        M(-26, -26, 52, 11, 5, vg(-26, -15, '#444c63', '#0b0e18', '#1d2232')); M(25, -29, 14, 17, 4, vg(-29, -12, '#3c4358', '#0b0e18', '#1b2030')); M(-31, -28, 9, 15, 3, vg(-28, -13, '#3c4358', '#0b0e18', '#1b2030'));
        lens(39, -20.5, 5.4); c.fillStyle = METAL(-30, -25); c.beginPath(); c.arc(0, -27, 3.4, Math.PI, 0); c.fill(); c.stroke(); c.beginPath(); c.arc(12, -20, 2.8, -1.6, 1.6); c.stroke();
      } else if (kind === 'plasma') {                                                                     // sci-fi plasma rifle
        P([[-46, -8], [-10, -13], [28, -9], [38, -4], [38, 7], [-10, 11], [-46, 8]], vg(-13, 11, '#e4ebfa', '#6f7ea6', '#a8b5d6')); c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(-40, -8, 60, 1.6);
        M(-30, -17, 40, 7, 3, DARK(-17, -10)); M(-24, -4, 32, 8, 4, vg(-4, 4, '#1b3b4a', '#061018', '#0d2230')); c.fillStyle = acc; c.shadowColor = acc; c.shadowBlur = 8; c.fillRect(-20, -1.5, 24, 3.4); c.shadowBlur = 0;
        for (let i = 0; i < 4; i++) { M(24 + i * 5, -9, 3, 17, 1, DARK(-9, 8)); c.fillStyle = acc; c.globalAlpha = 0.9; c.fillRect(25 + i * 5, -6, 1.4, 11); c.globalAlpha = 1; }
        M(42, -4, 26, 9, 3, DARK(-4, 5)); c.fillStyle = acc; c.shadowColor = acc; c.shadowBlur = 10; c.beginPath(); c.arc(68, 0.5, 3.2, 0, 6.2832); c.fill(); c.shadowBlur = 0;
        P([[-14, 10], [-4, 10], [-1, 28], [-11, 28]], POLY(10, 28)); guard(-1, 10, 18, 7); P([[-46, -6], [-58, -10], [-58, 12], [-46, 8]], POLY(-10, 12));
      } else if (kind === 'rocket') {                                                                     // shoulder-fired rocket launcher
        M(-52, -12, 104, 24, 10, vg(-12, 12, '#7b8a62', '#1f281a', '#4c5a3a')); c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(-48, -9, 96, 2); [-34, 10, 34].forEach((bx) => { c.fillStyle = '#2b341f'; c.fillRect(bx, -12, 4, 24); c.strokeRect(bx, -12, 4, 24); });
        c.fillStyle = '#e0a21c'; c.fillRect(-18, -12, 10, 24); c.strokeRect(-18, -12, 10, 24);
        P([[-52, -14], [-66, -18], [-66, 18], [-52, 14]], DARK(-18, 18)); M(46, -16, 14, 32, 4, DARK(-16, 16)); P([[58, -8], [80, 0], [58, 8]], vg(-8, 8, '#ff9a5a', '#a02a12', '#e0501e')); c.fillStyle = acc; c.fillRect(60, -2, 9, 4);
        M(-8, -24, 24, 8, 3, DARK(-24, -16)); lens(16, -20, 3.4); P([[-14, 12], [-4, 12], [0, 30], [-10, 30]], POLY(12, 30)); M(18, 12, 6, 14, 2, DARK(12, 26)); P([[-52, 4], [-62, 10], [-62, 18], [-50, 14]], POLY(4, 18));
      }
      c.restore();
    };
    // ---- back wall ----
    c.fillStyle = lin(0, GY, 0, FL, [[0, '#060916'], [0.3, '#0c1330'], [1, '#18214a']]); c.fillRect(X0, GY, GW, FL - GY);
    for (let x = X0; x < X1; x += 120) {                                      // armoured wall panels
      const px = Math.floor(x / 120) * 120;
      c.fillStyle = 'rgba(255,255,255,0.025)'; c.fillRect(px + 4, 52, 112, 300);
      c.strokeStyle = 'rgba(0,0,10,0.55)'; c.lineWidth = 2; c.beginPath(); c.moveTo(px, GY); c.lineTo(px, FL); c.stroke();
      c.strokeStyle = 'rgba(120,160,255,0.10)'; c.lineWidth = 1; c.beginPath(); c.moveTo(px + 2, GY); c.lineTo(px + 2, FL); c.stroke();
      for (const ry of [60, 120, 300, 440]) { c.fillStyle = 'rgba(160,190,255,0.28)'; c.beginPath(); c.arc(px + 8, ry, 1.6, 0, 6.3); c.arc(px + 112, ry, 1.6, 0, 6.3); c.fill(); }
    }
    [52, 354].forEach((y) => { c.fillStyle = lin(0, y, 0, y + 10, [[0, '#2b3769'], [1, '#0b1030']]); c.fillRect(X0, y, GW, 8); c.fillStyle = 'rgba(120,200,255,0.28)'; c.fillRect(X0, y, GW, 1.5); });
    // ---- ceiling: truss, LED strips, hanging lamps ----
    c.fillStyle = lin(0, GY, 0, 46, [[0, '#03050e'], [1, '#0d1330']]); c.fillRect(X0, GY, GW, 46 - GY);
    c.fillStyle = lin(0, 38, 0, 56, [[0, '#46538c'], [0.4, '#232c59'], [1, '#080b20']]); c.fillRect(X0, 38, GW, 18);
    c.strokeStyle = 'rgba(160,200,255,0.25)'; c.lineWidth = 1.4; for (let x = X0; x < X1; x += 60) { c.beginPath(); c.moveTo(x, 38); c.lineTo(x + 30, 56); c.lineTo(x + 60, 38); c.stroke(); }
    [[56, '#27e8ff'], [62, '#b36bff']].forEach(([y, col], i) => { c.fillStyle = col; c.globalAlpha = 0.9; c.fillRect(X0, y, GW, 2.5); c.globalAlpha = 0.18; c.fillRect(X0, y - 4, GW, 11); c.globalAlpha = 1; });
    const lamps = []; for (let x = X0 + 60; x < X1; x += 240) lamps.push(x);
    lamps.forEach((lx, i) => {
      const col = [['rgba(120,230,255,A)', '#aef4ff'], ['rgba(255,255,255,A)', '#ffffff'], ['rgba(255,170,70,A)', '#ffd09a'], ['rgba(190,130,255,A)', '#e2c6ff']][i % 4];
      c.save(); c.beginPath(); c.moveTo(lx - 14, 80); c.lineTo(lx + 14, 80); c.lineTo(lx + 150, FL + 34); c.lineTo(lx - 150, FL + 34); c.closePath();
      const g = c.createLinearGradient(0, 80, 0, FL + 34); g.addColorStop(0, col[0].replace('A', 0.30)); g.addColorStop(1, col[0].replace('A', 0.0)); c.fillStyle = g; c.fill(); c.restore();
      c.strokeStyle = '#1b2350'; c.lineWidth = 2; c.beginPath(); c.moveTo(lx, 56); c.lineTo(lx, 70); c.stroke();
      c.fillStyle = lin(0, 68, 0, 84, [[0, '#59679f'], [1, '#161d42']]); c.beginPath(); c.moveTo(lx - 10, 68); c.lineTo(lx + 10, 68); c.lineTo(lx + 22, 82); c.lineTo(lx - 22, 82); c.closePath(); c.fill(); c.strokeStyle = '#04071a'; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = col[1]; c.fillRect(lx - 16, 81, 32, 3.5); glow(lx, 86, 46, col[0], 0.75);
    });
    // ---- big blast-door emblem behind the character (also a soft halo so the character always reads) ----
    c.save(); glow(480, 290, 250, 'rgba(70,120,255,A)', 0.32);
    c.fillStyle = lin(480 - 150, 140, 480 + 150, 440, [[0, '#1d2858'], [1, '#0a0f2c']]); c.beginPath(); c.arc(480, 290, 148, 0, 6.3); c.fill(); c.lineWidth = 5; c.strokeStyle = '#04071a'; c.stroke();
    for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; c.strokeStyle = 'rgba(0,0,12,0.6)'; c.lineWidth = 3; c.beginPath(); c.moveTo(480 + Math.cos(a) * 60, 290 + Math.sin(a) * 60); c.lineTo(480 + Math.cos(a) * 146, 290 + Math.sin(a) * 146); c.stroke(); }
    c.lineWidth = 4; c.strokeStyle = '#27e8ff'; c.shadowColor = '#27e8ff'; c.shadowBlur = 14; c.beginPath(); c.arc(480, 290, 132, 0, 6.3); c.stroke();
    c.strokeStyle = '#ff8a1f'; c.shadowColor = '#ff8a1f'; c.lineWidth = 3; c.setLineDash([16, 10]); c.beginPath(); c.arc(480, 290, 116, 0, 6.3); c.stroke(); c.setLineDash([]); c.shadowBlur = 0;
    glow(480, 300, 120, 'rgba(120,200,255,A)', 0.22); c.restore();
    // ---- display cabinets (tall, glass, LED-framed) with weapon props ----
    const cabinet = (cx, w, y0, y1, acc, kinds, label) => {
      const x = cx - w / 2; glow(cx, (y0 + y1) / 2, w * 1.1, acc.glow, 0.20);
      rr(x, y0, w, y1 - y0, 6); c.fillStyle = '#0a1030'; c.fill(); c.lineWidth = 3; c.strokeStyle = '#04071a'; c.stroke();
      rr(x + 5, y0 + 5, w - 10, y1 - y0 - 10, 4); c.fillStyle = lin(0, y0, 0, y1, [[0, 'rgba(60,110,190,0.55)'], [1, 'rgba(14,22,70,0.85)']]); c.fill();
      c.strokeStyle = acc.col; c.lineWidth = 2; c.shadowColor = acc.col; c.shadowBlur = 10; rr(x + 5, y0 + 5, w - 10, y1 - y0 - 10, 4); c.stroke(); c.shadowBlur = 0;
      const n = kinds.length, sh = (y1 - y0 - 40) / n;
      kinds.forEach((k, i) => { const sy = y0 + 28 + sh * (i + 1); c.fillStyle = lin(0, sy - 3, 0, sy + 3, [[0, '#7183c0'], [1, '#1a2250']]); c.fillRect(x + 8, sy - 2, w - 16, 5); c.fillStyle = acc.col; c.globalAlpha = 0.8; c.fillRect(x + 8, sy + 3, w - 16, 1.6); c.globalAlpha = 1; prop(k, cx, sy - 20, Math.min(0.95, (w - 24) / ({ pistol: 54, rifle: 134, shotgun: 124, sniper: 154, plasma: 90, rocket: 130 })[k]), acc.col); });
      c.fillStyle = 'rgba(255,255,255,0.10)'; c.beginPath(); c.moveTo(x + 8, y0 + 8); c.lineTo(x + 30, y0 + 8); c.lineTo(x + 8, y0 + 60); c.closePath(); c.fill();
      rr(x + 10, y0 - 12, w - 20, 14, 3); c.fillStyle = '#0b1234'; c.fill(); c.strokeStyle = acc.col; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = acc.col; c.font = 'bold 9px Arial'; c.textAlign = 'center'; c.fillText(label, cx, y0 - 2);
    };
    const A = { c: { col: '#27e8ff', glow: 'rgba(39,232,255,A)' }, o: { col: '#ff8a1f', glow: 'rgba(255,138,31,A)' }, p: { col: '#b36bff', glow: 'rgba(179,107,255,A)' }, b: { col: '#3d8bff', glow: 'rgba(61,139,255,A)' } };
    const kinds = ['pistol', 'rifle', 'shotgun', 'sniper', 'plasma', 'rocket'];
    // centre pair beside the emblem, then rows continuing outward across the whole extended wall
    const cabs = [[318, 'c'], [642, 'o'], [-12 + 0, 'p'], [972, 'b']];
    cabinet(318, 112, 176, 436, A.c, ['rifle', 'pistol', 'shotgun'], 'ASSAULT');
    cabinet(642, 112, 176, 436, A.o, ['sniper', 'shotgun', 'pistol'], 'HEAVY');
    for (let i = 0, x = -440; x < X1; i++, x += 150) {
      if (x > 100 && x < 880) continue; const k = i * 2;
      cabinet(x, 104, 168, 436, [A.p, A.b, A.c, A.o][i % 4], [kinds[k % 6], kinds[(k + 1) % 6], kinds[(k + 3) % 6]], ['PLASMA', 'RAIL', 'ARC', 'BLAST'][i % 4]);
    }
    // wall-mounted weapon racks (pegboards) above the button columns
    const rack = (x, y, w, acc, ks) => { rr(x, y, w, 56, 5); c.fillStyle = '#0b1234'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = '#04071a'; c.stroke(); c.strokeStyle = acc; c.lineWidth = 1.6; c.shadowColor = acc; c.shadowBlur = 8; rr(x + 3, y + 3, w - 6, 50, 4); c.stroke(); c.shadowBlur = 0;
      for (let i = 0; i < ks.length; i++) { prop(ks[i], x + w * (i + 0.5) / ks.length, y + 26, 0.55, acc); } };
    rack(36, 80, 220, '#27e8ff', ['pistol', 'rifle', 'plasma']); rack(704, 80, 220, '#ff8a1f', ['shotgun', 'sniper', 'rocket']);
    rack(-300, 90, 230, '#b36bff', ['rocket', 'rifle', 'pistol']); rack(1030, 90, 230, '#3d8bff', ['sniper', 'plasma', 'shotgun']);
    // ---- holographic panels ----
    const holo = (x, y, w, h, col, mode) => {
      c.save(); glow(x + w / 2, y + h / 2, w * 0.9, col.replace(')', ',A)').replace('rgb', 'rgba'), 0.20);
      rr(x, y, w, h, 5); c.fillStyle = col.replace(')', ',0.12)').replace('rgb', 'rgba'); c.fill(); c.lineWidth = 1.6; c.strokeStyle = col; c.shadowColor = col; c.shadowBlur = 8; c.stroke(); c.shadowBlur = 0;
      c.strokeStyle = col; c.globalAlpha = 0.65; c.lineWidth = 1.4;
      if (mode === 0) { c.beginPath(); for (let i = 0; i <= 10; i++) { const px = x + 8 + i * (w - 16) / 10, py = y + h - 10 - (6 + ((i * 37) % 23)) * (h - 24) / 30; i ? c.lineTo(px, py) : c.moveTo(px, py); } c.stroke(); }
      else if (mode === 1) { for (let i = 0; i < 5; i++) { c.fillStyle = col; c.fillRect(x + 8, y + 8 + i * (h - 16) / 5, (w - 16) * (0.3 + ((i * 53) % 60) / 100), 4); } }
      else { c.beginPath(); c.arc(x + w / 2, y + h / 2, h * 0.32, 0, 6.3); c.stroke(); c.beginPath(); c.arc(x + w / 2, y + h / 2, h * 0.16, 0, 6.3); c.stroke(); c.beginPath(); c.moveTo(x + 8, y + h / 2); c.lineTo(x + w - 8, y + h / 2); c.stroke(); }
      c.restore();
    };
    holo(372, 112, 78, 50, 'rgb(39,232,255)', 0); holo(510, 106, 78, 50, 'rgb(179,107,255)', 2); holo(-190, 215, 80, 52, 'rgb(255,138,31)', 1); holo(1070, 225, 80, 52, 'rgb(39,232,255)', 2);
    holo(-80, 150, 70, 44, 'rgb(61,139,255)', 0); holo(970, 150, 70, 44, 'rgb(255,138,31)', 1);
    // ---- structural pillars with hazard stripes at the arena edges, and a service door + lights ----
    [[-18, 36], [942, 36]].forEach(([px, pw]) => { c.fillStyle = lin(px, 0, px + pw, 0, [[0, '#0d1331'], [0.5, '#2f3a70'], [1, '#0a0f28']]); c.fillRect(px, GY, pw, FL - GY + 12); hazard(px, 340, pw, 22); hazard(px, 120, pw, 22); c.strokeStyle = '#04071a'; c.lineWidth = 3; c.strokeRect(px, GY, pw, FL - GY + 12); c.fillStyle = '#27e8ff'; c.fillRect(px + pw / 2 - 1.5, 150, 3, 180); });
    // ---- low equipment lockers + hazard band at the wall base ----
    hazard(X0, FL - 14, GW, 8); c.fillStyle = 'rgba(0,0,12,0.6)'; c.fillRect(X0, FL - 6, GW, 6);
    for (let x = X0 + 30; x < X1; x += 190) { if (x > 230 && x < 740) continue; rr(x, FL - 56, 70, 42, 4); c.fillStyle = '#121a40'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = '#04071a'; c.stroke(); c.fillStyle = NEON[Math.floor(x / 190) & 3]; c.fillRect(x + 8, FL - 48, 54, 3); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(x + 8, FL - 40, 54, 20); }
    // ---- polished floor ----
    c.fillStyle = lin(0, FL, 0, GY + GH, [[0, '#18234f'], [0.18, '#0e1636'], [1, '#04061a']]); c.fillRect(X0, FL, GW, GY + GH - FL);
    c.save(); c.beginPath(); c.rect(X0, FL, GW, GH); c.clip();
    for (let x0 = -1800; x0 <= 2800; x0 += 140) { c.strokeStyle = 'rgba(110,160,255,0.10)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(480 + (x0 - 480) * 0.12, FL); c.lineTo(x0, GY + GH); c.stroke(); }
    [14, 40, 78, 130, 200, 290].forEach((d) => { c.strokeStyle = 'rgba(110,160,255,' + Math.max(0.05, 0.16 - d / 2400) + ')'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(X0, FL + d); c.lineTo(X1, FL + d); c.stroke(); });
    lamps.forEach((lx, i) => { const col = ['rgba(120,230,255,A)', 'rgba(255,255,255,A)', 'rgba(255,170,70,A)', 'rgba(190,130,255,A)'][i % 4]; c.save(); c.translate(lx, FL + 40); c.scale(1, 0.16); const g = c.createRadialGradient(0, 0, 0, 0, 0, 180); g.addColorStop(0, col.replace('A', 0.38)); g.addColorStop(1, col.replace('A', 0)); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 180, 0, 6.3); c.fill(); c.restore(); });
    // reflections of the cabinets in the floor
    [[318, 'rgba(39,232,255,A)'], [642, 'rgba(255,138,31,A)']].forEach(([x, col]) => { c.save(); c.translate(x, FL + 8); c.scale(1, 0.55); const g = c.createRadialGradient(0, 0, 0, 0, 0, 80); g.addColorStop(0, col.replace('A', 0.26)); g.addColorStop(1, col.replace('A', 0)); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 80, 0, 6.3); c.fill(); c.restore(); });
    c.restore();
    c.fillStyle = '#27e8ff'; c.shadowColor = '#27e8ff'; c.shadowBlur = 12; c.fillRect(X0, FL - 1, GW, 2.4); c.shadowBlur = 0;
    // ---- showroom podium under the character (feet are at y = 500) ----
    c.save(); c.translate(480, 506); c.scale(1, 0.13);
    const pg = c.createRadialGradient(0, 0, 0, 0, 0, 210); pg.addColorStop(0, 'rgba(120,200,255,0.55)'); pg.addColorStop(1, 'rgba(60,110,255,0)'); c.fillStyle = pg; c.beginPath(); c.arc(0, 0, 210, 0, 6.3); c.fill();
    c.fillStyle = '#10183e'; c.beginPath(); c.arc(0, 0, 150, 0, 6.3); c.fill(); c.lineWidth = 16; c.strokeStyle = '#27e8ff'; c.shadowColor = '#27e8ff'; c.shadowBlur = 40; c.beginPath(); c.arc(0, 0, 150, 0, 6.3); c.stroke();
    c.lineWidth = 12; c.strokeStyle = '#ff8a1f'; c.shadowColor = '#ff8a1f'; c.beginPath(); c.arc(0, 0, 112, 0, 6.3); c.stroke(); c.restore();
    // light shaft from the podium up the wall
    c.save(); c.beginPath(); c.moveTo(380, 500); c.lineTo(580, 500); c.lineTo(540, 190); c.lineTo(420, 190); c.closePath(); const sg = c.createLinearGradient(0, 500, 0, 190); sg.addColorStop(0, 'rgba(120,210,255,0.14)'); sg.addColorStop(1, 'rgba(120,210,255,0)'); c.fillStyle = sg; c.fill(); c.restore();
    // darker side columns so the DOM button stacks keep their contrast
    [[X0, 262, 0.55, 1], [698, X1, 0.55, -1]].forEach(([a, b, al, dir]) => { const g = c.createLinearGradient(dir > 0 ? a : b, 0, dir > 0 ? b : a, 0); g.addColorStop(0, 'rgba(2,4,16,' + al + ')'); g.addColorStop(1, 'rgba(2,4,16,0)'); c.fillStyle = g; c.fillRect(a, GY, b - a, GH); });
    t.refresh();
    // tiny bulb glows (animated: they pulse)
    const mk = (key, w, h, fn) => { const tx = tm.createCanvas(key, w, h), cx = tx.getContext('2d'); fn(cx); tx.refresh(); };
    mk('garGlow', 64, 64, (cx) => { const g = cx.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.3, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); cx.fillStyle = g; cx.fillRect(0, 0, 64, 64); });
    mk('garScan', 90, 6, (cx) => { const g = cx.createLinearGradient(0, 0, 0, 6); g.addColorStop(0, 'rgba(160,240,255,0)'); g.addColorStop(0.5, 'rgba(160,240,255,0.9)'); g.addColorStop(1, 'rgba(160,240,255,0)'); cx.fillStyle = g; cx.fillRect(0, 0, 90, 6); });
    return lamps;
  }
  function drawGarage(sc) {
    const lamps = garageTextures(sc) || [];
    sc.add.rectangle(-1400, -700, 4000, 2400, 0x0a0f24).setOrigin(0, 0).setDepth(-11);                  // flat colour behind/beyond the texture: never black
    sc.add.image(-480, -150, 'garageBG').setOrigin(0, 0).setScale(1 / 1.25).setDepth(-10);
    const tints = [0x78e6ff, 0xffffff, 0xffaa46, 0xbe82ff];
    for (let x = -420, i = 0; x < 1440; x += 240, i++) { if (x < -480 || x > 1440) continue; const g = sc.add.image(x, 86, 'garGlow').setTint(tints[i % 4]).setBlendMode(Phaser.BlendModes.ADD).setScale(1.5).setAlpha(0.7).setDepth(-9); sc.tweens.add({ targets: g, alpha: 1, duration: 1400 + (i % 3) * 500, yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: i * 170 }); }
    [[372 + 39, 112], [510 + 39, 106]].forEach(([x, y], i) => { const s = sc.add.image(x, y + 4, 'garScan').setBlendMode(Phaser.BlendModes.ADD).setDepth(-9).setAlpha(0.7).setScale(0.85, 1); sc.tweens.add({ targets: s, y: y + 46, duration: 2200 + i * 600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' }); });
  }

  // =====================  Scenes  =====================
  if (typeof Phaser !== 'undefined') {
    class BootScene extends Phaser.Scene {
      constructor() { super('Boot'); }
      create() {
        window.__bulletriftStarted = true;
        sizeGame();
        const g = this.make.graphics({ x: 0, y: 0, add: false });
        const tex = (key, w, h, k, fn) => { g.clear(); fn(); g.generateTexture(key, Math.ceil(w * k), Math.ceil(h * k)); };
        const looks = [];
        SKINS.forEach((sk, i) => ['M', 'F'].forEach((n) => looks.push([n + i, n === 'M' ? 'male' : 'female', sk[n]])));
        looks.push(['R', 'robot', [0x8997b0, 0xff3355, 0x8997b0]]);
        looks.forEach(([id, kind, pal]) => {
          ['n', 'b', 'h', 'w'].forEach((st) => tex('h' + id + st, 34, 32, 4, () => drawHead(g, 4, kind, pal, st)));
          tex('t' + id, 26, 26, 4, () => drawTorso(g, 4, kind, pal));
          tex('u' + id, 13, 13, 4, () => drawThigh(g, 4, kind, pal));
          tex('k' + id, 14, 15, 4, () => drawShin(g, 4, kind, pal));
          tex('a' + id, 20, 11, 4, () => drawArm(g, 4, kind, pal));
        });
        [...KEYS, 'rocket'].forEach((k) => tex('w_' + k, 64, 20, 4, () => drawWeapon(g, k, 4)));
        tex('laserproj', 24, 8, 2, () => { g.fillStyle(0x27e8ff, 0.35); g.fillRect(0, 5, 30, 6); g.fillStyle(0x7ff3ff, 0.8); g.fillRect(16, 4, 24, 8); g.fillStyle(0xd9fdff, 1); g.fillEllipse(40, 8, 16, 10); g.fillStyle(0xffffff, 1); g.fillEllipse(42, 8, 8, 5); });
        tex('flameproj', 12, 12, 2, () => { g.fillStyle(0xff4a1f, 0.55); g.fillCircle(12, 12, 11); g.fillStyle(0xff8a1f, 0.85); g.fillCircle(12, 12, 8); g.fillStyle(0xffd23b, 1); g.fillCircle(13, 12, 5); g.fillStyle(0xfff3a0, 1); g.fillCircle(14, 12, 2.5); });
        const star = (cx, cy, R, r, n) => { const pts = []; for (let i = 0; i < n * 2; i++) { const a = i * Math.PI / n, rad = i % 2 ? r : R; pts.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad }); } g.fillPoints(pts, true); };
        tex('flash', 64, 64, 1, () => { g.fillStyle(0xff8a1f, 0.9); star(32, 32, 30, 11, 8); g.fillStyle(0xfff3a0, 1); star(32, 32, 20, 7, 8); g.fillStyle(0xffffff, 1); g.fillCircle(32, 32, 7); });
        tex('cone', 64, 32, 1, () => {
          g.fillStyle(0xff8a1f, 0.95); g.fillPoints([{ x: 0, y: 16 }, { x: 16, y: 6 }, { x: 64, y: 16 }, { x: 16, y: 26 }], true);
          g.fillStyle(0xffd23b, 1); g.fillPoints([{ x: 0, y: 16 }, { x: 14, y: 10 }, { x: 44, y: 16 }, { x: 14, y: 22 }], true);
          g.fillStyle(0xffffff, 1); g.fillPoints([{ x: 0, y: 16 }, { x: 10, y: 13 }, { x: 24, y: 16 }, { x: 10, y: 19 }], true);
        });
        // rocket (RPG-style): fire trail, thin shaft with tail fins, pear-shaped olive warhead with a dark tip (same 40x16 size as the bullet, same head position)
        tex('rocketproj', 20, 8, 2, () => {
          g.fillStyle(0xff8a1f, 0.4); g.fillTriangle(0, 8, 10, 4.5, 10, 11.5); g.fillStyle(0xffd23b, 0.85); g.fillTriangle(3, 8, 10, 6, 10, 10);
          g.fillStyle(0x30343f, 1); g.fillRect(9, 6.5, 14, 3); g.fillTriangle(8, 4, 13, 6.5, 8, 6.5); g.fillTriangle(8, 12, 13, 9.5, 8, 9.5);
          g.fillStyle(0x6b7a3c, 1); g.fillEllipse(27, 8, 17, 12); g.fillStyle(0x86974c, 1); g.fillEllipse(26, 6.5, 11, 4.5);
          g.fillStyle(0x3a3f33, 1); g.fillRect(33.5, 6, 4, 4); g.fillStyle(0x262a22, 1); g.fillCircle(37.5, 8, 2);
        });
        tex('bullet', 20, 8, 2, () => { g.fillStyle(0xff8a1f, 0.35); g.fillRect(0, 5, 18, 6); g.fillStyle(0xffd23b, 0.75); g.fillRect(12, 4, 12, 8); g.fillStyle(0xffee55, 1); g.fillEllipse(28, 8, 24, 12); g.fillStyle(0xffffff, 1); g.fillEllipse(30, 8, 12, 6); });
        tex('blank', 24, 50, 1, () => { g.fillStyle(0xffffff, 0.01); g.fillRect(0, 0, 24, 50); });
        tex('cloud', 160, 60, 1, () => { g.fillStyle(0xffffff, 0.9); [[40, 38, 70, 34], [80, 28, 80, 40], [118, 38, 70, 32], [80, 42, 130, 26]].forEach(([x, y, w, h]) => g.fillEllipse(x, y, w, h)); g.fillStyle(0xcfe6ff, 0.8); g.fillEllipse(80, 50, 120, 12); });
        tex('plat', 64, 24, 2, () => {
          const { rr, ln, ci } = pen(g, 2, 0); g.fillStyle(0x4a4f78, 1); g.fillRect(0, 0, 128, 48);
          g.fillStyle(0x6a72a8, 1); g.fillRect(0, 0, 128, 10); g.fillStyle(0x363a5c, 1); g.fillRect(0, 34, 128, 14);
          ln(0, 0, 64, 0, 0, 0); [0, 32].forEach((x) => ln(x, 0, x, 24, 0x2b2f4c, 1.2)); [[4, 12], [28, 12], [36, 12], [60, 12]].forEach(([x, y]) => ci(x, y, 1.3, 0x9aa3d8));
        });
        tex('ground', 64, 40, 2, () => {
          const { ln, ci } = pen(g, 2, 0); g.fillStyle(0x3b3358, 1); g.fillRect(0, 0, 128, 80); g.fillStyle(0x5a4a8a, 1); g.fillRect(0, 0, 128, 12);
          g.fillStyle(0x2e2848, 1); g.fillRect(0, 56, 128, 24);
          [[8, 14, 20, 30], [40, 18, 34, 40], [80, 12, 90, 34], [110, 20, 104, 44]].forEach(([a, b, c, d]) => ln(a, b, c, d, 0x241e3b, 1.4)); [[14, 28], [52, 32], [96, 26]].forEach(([x, y]) => ci(x, y, 1.6, 0x27e8ff));
        });
        tex('crate', 40, 40, 2, () => {
          const { rr, ln } = pen(g, 2, 0); rr(0.8, 0.8, 38.4, 38.4, 3, 0xc98a47);
          [10, 20, 30].forEach((y) => ln(1, y, 39, y, 0x9a6530, 1)); rr(3, 3, 34, 34, 2, 0xd89a55); ln(4, 4, 36, 36, 0x8a5a2a, 2); ln(36, 4, 4, 36, 0x8a5a2a, 2);
          [[5, 5], [35, 5], [5, 35], [35, 35]].forEach(([x, y]) => { g.fillStyle(0x3a2a1a, 1); g.fillCircle(x * 2, y * 2, 2.5); });
        });
        g.destroy();
        UKEYS.forEach((k) => { try { document.querySelector('.wcard[data-w="' + k + '"] img').src = this.textures.get('w_' + k).getSourceImage().toDataURL(); } catch (e) { /* icon optional */ } });
        this.scene.start('Lobby');
      }
    }

    class LobbyScene extends Phaser.Scene {
      constructor() { super('Lobby'); }
      create() {
        document.body.classList.remove('ingame', 'mplive'); AUD.musicSet('lobby');
        bindFit(this); drawGarage(this);                  // lobby-only background (the arenas keep their own)
        this.add.ellipse(480, 500, 190, 20, OUT, 0.3).setDepth(3);
        this.rig = makeRig(this, lookId(), S.weapon, 3.6, 5);
        for (let i = 0; i < 10; i++) {
          const c = this.add.circle(Phaser.Math.Between(40, 920), Phaser.Math.Between(150, 460), 3, i % 2 ? 0x27e8ff : 0xff8a1f, 0.8);
          this.tweens.add({ targets: c, y: c.y - 60, alpha: 0, duration: Phaser.Math.Between(2500, 4500), repeat: -1, delay: i * 250 });
        }
                BR.refresh = () => { if (this.sys.isActive()) this.look(); };
      }
      look() { this.rig.destroy(); this.rig = makeRig(this, lookId(), S.weapon, 3.6, 5); }
      update(time, delta) {
        const cy = 500 - 25 * 3.6, wp = worldPointer(this), a = (isTouch || !M.has) ? 0.12 : Phaser.Math.Angle.Between(480, cy - 22, wp[0], wp[1]);
        this.rig.update(480, cy, { aim: a, vx: 0, vy: 0, ground: true, t: time, dt: delta, rot: 0, pose: '', reload: 0, head: (time % 3400) < 130 ? 'b' : 'n', hideGun: false });
      }
    }

    class ArenaScene extends Phaser.Scene {
      constructor() { super('Arena'); }
      create() {
        XPS.hide(); document.body.classList.add('ingame'); document.body.classList.toggle('mplive', !!BR.mpLive); BR.over = false; T.aimAng = null;      // (touch) each match starts with the default aim until the aim stick is used
        if (!SER.active) serReset();                  // a fresh series starts whenever Play vs Robot / PLAY AGAIN begins one
        this.input.mouse.disableContextMenu(); M.down = false; M.latch = false;
        // Phaser rebuilds the physics world on every scene restart (match 2/3, PLAY AGAIN, back from lobby) using the canvas
        // PIXEL size, which moves the right wall away from the arena edge. Pin the world to the arena so both walls always match.
        this.physics.world.setBounds(0, 0, W, H);
        this.mapId = BR.mpMap && MAPS[BR.mpMap] ? BR.mpMap : MAPS[S.map] ? S.map : 'neon'; this.spawnY = MAPS[this.mapId].spawnY;   // fixed for the whole match (and series): weapon selection never changes it
        bindFit(this);
        if (this.mapId === 'nature') { drawNatureBackground(this); this.buildNature(); } else if (this.mapId === 'desert') { drawDesertBackground(this); this.buildDesert(); } else if (this.mapId === 'bunker') { drawBunkerBackground(this); this.buildBunker(); } else if (this.mapId === 'frozen') { drawFrozenBackground(this); this.buildFrozen(); } else if (this.mapId === 'school') { drawSchoolBackground(this); xSceneBuild(this, 'school', 'schFore', schoolFx); } else if (this.mapId === 'hospital') { drawHospitalBackground(this); xSceneBuild(this, 'hospital', 'hosFore', hospitalFx); } else if (this.mapId === 'factory') { drawFactoryBackground(this); xSceneBuild(this, 'factory', 'facFore', factoryFx); } else { drawBackground(this); this.buildArena(); }
        this.state = 'select';                        // frozen until the pre-match weapon choice is made (beginMatch)
        this.bullets = this.physics.add.group({ allowGravity: false });
        this.mp = BR.mpLive || null;                  // live 1v1: the 'bot' is the other player, driven by the server's messages
        this.px = this.mp && !this.mp.host ? 880 : 80; this.bx = 960 - this.px;   // host starts left, guest right (same absolute coordinates on both screens)
        if (this.mp && BR.mpOpponent) ensureLook(BR.mpOpponent.lookId);
        this.player = this.makeFighter(this.px, lookId());
        this.bot = this.makeFighter(this.bx, this.mp && BR.mpOpponent ? BR.mpOpponent.lookId : 'R');
        this.tags = null; if (this.mp) this.mkTags();
        if (this.mp) { this.bot.remote = true; this.bot.body.setAllowGravity(false); this.bot.remoteGround = true; }
        this.physics.add.collider([this.player, this.bot], this.solids);
        this.physics.add.collider(this.bullets, this.solids, (a, b) => { const bl = a.isBullet ? a : b; this.impact(bl.x, bl.y, 0xffee55); this.boom(bl); bl.destroy(); });
        this.physics.add.overlap(this.bullets, this.player, this.onHit, null, this);
        this.physics.add.overlap(this.bullets, this.bot, this.onHit, null, this);
        this.keys = this.input.keyboard.addKeys('W,A,D,SPACE,UP,LEFT,RIGHT,R');
        resetInput(this);
        this.buildHud();
        this.stepFn = () => { this.stepGuard(this.player); if (!this.mp) this.stepGuard(this.bot); this.sweepBullets(); };
        this.physics.world.on('worldstep', this.stepFn);
        this.events.once('shutdown', () => { if (this.physics.world) this.physics.world.off('worldstep', this.stepFn); });
        this.botWeapon = S.difficulty === 'impossible' ? 'rocket' : Phaser.Utils.Array.GetRandom(BOT_KEYS);       // the robot keeps its existing random weapon (IMPOSSIBLE: the rocket launcher)
        this.spawn(this.player, this.px, 'pistol'); this.spawn(this.bot, this.bx, 'pistol');   // neutral placeholders (the robot's weapon is not shown before you choose); both are re-spawned when the match begins
        this.botDir = 0; this.climb = null; this.platSince = 0; this.botNextMove = 0; this.pHist = []; this.botNextShot = this.time.now + diff().first;
        this.events.once('shutdown', () => { resetInput(this); WeaponSelect.close(); BR.selecting = false; AUD.run(false); });
        if (this.mp) this.mpInit(); else this.openSelect();       // online: the server's 'weapon' phase opens the weapon screen
      }
      // Weapon selection runs before EVERY match (1, 2, 3, PLAY AGAIN). The series score is untouched; the cursor is freed for the menu.
      openSelect() {
        BR.selecting = true; plRelease();
        WeaponSelect.open({
          mode: this.mp ? 'multiplayer' : 'robot', title: 'CHOOSE YOUR WEAPON', subtitle: (this.mp ? 'MULTIPLAYER 1V1   -   ' : '') + 'MATCH ' + SER.match + ' OF 3',
          onDone: (k, how) => (this.mp ? this.mpPick(k, how) : this.beginMatch(k)), onBack: () => BR.go('Lobby')
        });
      }
      beginMatch(k) {
        if (this.state !== 'select') return;                       // never starts twice
        BR.selecting = false;
        if (this.mp) this.botWeapon = WEAPONS[this.mp.oppWeapon] ? this.mp.oppWeapon : 'pistol';
        else if (S.difficulty === 'impossible') this.botWeapon = 'rocket'; else if (this.botWeapon === 'rocket') this.botWeapon = Phaser.Utils.Array.GetRandom(BOT_KEYS);   // (difficulty can change between series)
        this.spawn(this.player, this.px, WEAPONS[k] && !isLocked(k) ? k : 'pistol'); this.spawn(this.bot, this.bx, this.botWeapon);   // fresh health, ammo and spawn protection for both
        this.botDir = 0; this.climb = null; this.platSince = 0; this.botNextMove = 0; this.pHist = []; this.botNextShot = this.time.now + diff().first;
        this.state = 'fight'; resetInput(this); AUD.musicSet('match'); AUD.sfx('bell', null, 'match');   // match-start bell, once, at the moment the fight really begins
        plRequest();                                               // the CONFIRM click (or a later click, after a timeout) locks the mouse for play
      }
      // ---------- live 1v1 (server-authoritative: health, damage, hits, rounds, scores and match result all come from the server) ----------
      // The server drives the flow: phase 'weapon' -> weapon screen, 'countdown' -> spawn + 3-2-1, 'fight', then 'round_end' (and 'match_end' after the last round).
      // Each round re-creates this scene (like the robot series); the live connection and any early messages are kept by the service in between.
      mpInit() {
        const mp = this.mp; this.mySlot = mp.slot; SER.active = true; if (!mp.sid) mp.sid = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        this.mpFid = 0; this.rs = null; this.mpNext = 0; this.mpGone = false; this.mpLeaving = false; this.mpHold = []; this.mpMine = null; this.mpOver = false; this.mpEndObjs = [];
        this.mpPhaseSeen = false; this.mpRoundDone = false; this.mpOppLeft = false; this.mpWhy = null; this.mpWait = null; this.mpFightAt = 0;   // (Phaser re-uses this scene object on every restart: nothing may carry over)
        this.mpFinal = null; this.mpSeriesShown = false; this.mpPanelAt = 0; this.mpNextMsg = false; this.mpReOpen = null; this.mpReState = 'none'; this.mpPeerUntil = 0; this.mpDown = false; this.mpCd = null;
        const f = { fontFamily: 'Arial Black, Arial, sans-serif', stroke: '#101028' };
        this.netTxt = this.add.text(W / 2, 112, '', Object.assign({ fontSize: '15px', color: '#ffe38a', strokeThickness: 4 }, f)).setOrigin(0.5).setDepth(40).setVisible(false);
        this.cdTxt = this.add.text(W / 2, H / 2 - 40, '', Object.assign({ fontSize: '84px', color: '#ffffff', strokeThickness: 8 }, f)).setOrigin(0.5).setDepth(40).setVisible(false);
        mp.listen((m) => this.mpOnNet(m));
        this.events.once('shutdown', () => { if (BR.mpLive === mp) { mp.listen(null); if (this.mpHold.length) mp.requeue(this.mpHold); } });
      }
      mpOnNet(m) {
        if (!m || this.mpGone) return;
        if (this.mpLeaving) { this.mpHold.push(m); return; }       // this scene is about to be replaced: the next one handles it
        switch (m.t) {
          case 'phase': this.mpPhase(m); break;
          case 'opp': if (isFinite(m.x) && isFinite(m.y)) this.rs = { x: Phaser.Math.Clamp(+m.x, 0, W), y: Phaser.Math.Clamp(+m.y, -100, 700), vx: +m.vx || 0, vy: +m.vy || 0, a: +m.a || 0, g: !!m.g }; break;
          case 'fire': if (this.state === 'fight' && this.bot.alive && isFinite(m.a) && WEAPONS[this.bot.wk]) { this.bot.aim = +m.a; if (this.bot.ammo <= 0 && !this.bot.reloadUntil) this.bot.ammo = 1; this.fire(this.bot, this.time.now); } break;
          case 'reload': if (m.slot !== this.mySlot && this.state === 'fight') this.bot.reloadUntil = this.time.now + (+m.ms || 0); break;
          case 'damage': this.mpDamage(m); break;
          case 'round_end': this.mpRoundEnd(m); break;
          case 'match_end': this.mpMatchEnd(m); break;
          case 'resume': this.mpResume(m); break;
          case 'conn': this.mpConn(m.up); break;
          case 'peer': if (m.state === 'away') { this.mpPeerUntil = this.time.now + (+m.ms || 10000); } else { this.mpPeerUntil = 0; this.mpNetText(''); } break;
          case 'rematch_open': this.mpRematchOpen(m); break;
          case 'rematch_vote': this.mpReState = this.mpReState === 'me' ? 'me' : 'them'; this.mpEndScreen(); break;
          case 'rematch_go': this.mpLeaving = true; SER.active = false; this.mp.sid = null; BR.go('Arena'); break;
          case 'rematch_end': this.mpRematchEnd(m.reason); break;
          case 'left': if (m.lost) this.mpLeft(true); else this.mpOppLeft = true; break;              // the 'match_end' that follows carries the result
          case 'closed': if (!this.mpOver) this.mpLeft(true); break;
          default: break;
        }
      }
      mpNetText(t) { if (this.netTxt) this.netTxt.setText(t).setVisible(!!t); }
      mpPhase(m) {
        const slot = this.mySlot;
        if (m.phase === 'weapon') {
          if (this.state === 'over') { this.mpHold.push(m); this.mpNextMsg = true; this.mpTryNext(); return; }       // next round: wait until this round's result screen has been seen
          if (this.state !== 'select' || this.mpPhaseSeen) return;
          this.mpPhaseSeen = true; SER.match = m.round || 1; SER.p = (m.scores || [0, 0])[slot] | 0; SER.b = (m.scores || [0, 0])[1 - slot] | 0; this.refreshScore();
          const left = (+m.ms || 15000) - (performance.now() - (m._at || performance.now()));
          BR.selecting = true; plRelease();
          WeaponSelect.open({ mode: 'multiplayer', title: 'CHOOSE YOUR WEAPON', subtitle: 'MULTIPLAYER 1V1   -   MATCH ' + SER.match, seconds: Math.max(2, left / 1000 - 0.4), exclude: ['rocket'].concat(MP_NEW_WEAPONS ? [] : NEW_WEAPONS),
            onDone: (k, how) => this.mpPick(k, how), onBack: () => BR.go('Lobby') });
        } else if (m.phase === 'countdown') {
          WeaponSelect.close(); BR.selecting = false; if (this.waitTxt) { this.waitTxt.destroy(); this.waitTxt = null; }
          if (this.state !== 'select') return;
          const w = Array.isArray(m.weapons) ? m.weapons : [];
          const mine = mpWeaponOk(w[slot]) ? w[slot] : 'pistol', theirs = WEAPONS[w[1 - slot]] ? w[1 - slot] : 'pistol';
          if (this.mpMine && this.mpMine !== mine) console.warn('[weapons] you picked "' + this.mpMine + '" but the match server assigned "' + w[slot] + '" - the server weapon list (shared/gamedata.js on the Worker) is probably not updated');
          this.spawn(this.player, this.px, mine); this.spawn(this.bot, this.bx, theirs); this.botWeapon = theirs;
          const end = performance.now() + (+m.ms || 3000) - (performance.now() - (m._at || performance.now()));
          this.mpCd = end;
        } else if (m.phase === 'fight') {
          if (this.state !== 'select') return;
          WeaponSelect.close(); BR.selecting = false; this.mpCd = null; this.cdTxt.setVisible(false);
          this.rs = null; this.player.invulUntil = 0; this.bot.invulUntil = 0;
          const h = Array.isArray(m.health) ? m.health : [P.health, P.health]; this.player.hp = h[slot]; this.bot.hp = h[1 - slot];
          this.state = 'fight'; resetInput(this); AUD.musicSet('match'); AUD.sfx('bell', null, 'match'); plRequest();
          this.mpFightAt = this.time.now;
        }
      }
      mpPick(k, how) {
        if (this.state !== 'select') return;
        this.mpMine = mpWeaponOk(k) && !isLocked(k) ? k : 'pistol'; this.mp.send({ t: 'weapon', k: this.mpMine, how: how === 'timeout' ? 'timeout' : 'confirm' });
        this.waitTxt = this.add.text(W / 2, H / 2, 'WAITING FOR ' + oppName() + '...', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '30px', color: '#ffffff', stroke: '#101028', strokeThickness: 6 }).setOrigin(0.5).setDepth(40);
      }
      // health comes ONLY from the server: the hurt effects (voice, flash, damage number) play when it drops
      mpDamage(m) {
        if (!Array.isArray(m.health)) return;
        const slot = this.mySlot, tgt = m.target === slot ? this.player : this.bot;
        const set = (f, hp) => { f.hp = Phaser.Math.Clamp(+hp || 0, 0, P.health); };
        const was = tgt.hp; set(this.player, m.health[slot]); set(this.bot, m.health[1 - slot]);
        if (tgt.alive && tgt.hp < was) this.hurtFx(tgt, was - tgt.hp);
      }
      hurtFx(tg, dmg) {
        if (tg === this.player) { if (!AUD.sfx(gl() === 'F' ? 'damageF' : 'damageM', null, 'p', undefined, S.damageVol)) AUD.sfx('damage', () => beep(120, 0.08, 'triangle', 0.08), 'p', undefined, S.damageVol); } else beep(120, 0.08, 'triangle', 0.08);
        this.impact(tg.x, tg.y - 6, 0xff5577); tg.hurtUntil = this.time.now + 260;
        tg.rig.tint(true); this.time.delayedCall(80, () => tg.rig && tg.rig.tint(false));
        if (tg === this.player) this.cameras.main.shake(90, 0.004);
        const t = this.add.text(tg.x, tg.y - 36, '-' + dmg, { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '16px', color: '#ff5577', stroke: '#101028', strokeThickness: 4 }).setOrigin(0.5).setDepth(12);
        this.tweens.add({ targets: t, y: t.y - 30, alpha: 0, duration: 600, onComplete: () => t.destroy() });
      }
      mpHalt() {                                                   // common "this match screen is finished" clean-up
        WeaponSelect.close(); BR.selecting = false; if (this.waitTxt) { this.waitTxt.destroy(); this.waitTxt = null; }
        this.cdTxt.setVisible(false); this.mpCd = null; this.mpPeerUntil = 0; this.mpNetText('');
        if (this.state !== 'over') { this.state = 'over'; BR.over = true; AUD.run(false); AUD.musicSet(null); }
        plRelease(); resetInput(this);
      }
      mpRoundEnd(m) {
        const slot = this.mySlot, sc = Array.isArray(m.scores) ? m.scores : [0, 0];
        if (this.mpOver || this.mpRoundDone) return; this.mpRoundDone = true;
        if (Array.isArray(m.health)) { this.player.hp = m.health[slot]; this.bot.hp = m.health[1 - slot]; }
        const draw = m.winner === null || m.winner === undefined, won = m.winner === slot;
        this.mpHalt(); SER.p = sc[slot] | 0; SER.b = sc[1 - slot] | 0; this.refreshScore();
        AUD.sfx(draw ? 'defeat' : won ? 'victory' : 'defeat');
        if (!draw) {
          const tg = won ? this.bot : this.player; tg.hp = 0; tg.alive = false; tg.setAcceleration(0, 0);
          const dir = Math.cos(tg.aim) >= 0 ? 1 : -1; this.tweens.add({ targets: tg, rot: -dir * 1.45, duration: 380, ease: 'Quad.easeIn' });
          this.impact(tg.x, tg.y - 6, 0xff5577); this.cameras.main.shake(180, 0.006); (won ? this.player : this.bot).pose = 'win';
        }
        const decided = sc[0] >= 2 || sc[1] >= 2 || (m.round | 0) >= 5;
        if (decided && !this.mpGone && !this.mpPeerUntil && this.mySlot !== undefined) {   // the whole series is decided: pay XP once (never per round, never for a disconnect / abandoned match)
          const sw = (sc[slot] | 0) > (sc[1 - slot] | 0);
          const xr = XPS.reward('o' + this.mp.sid, [['Match completed', XP_O.done], ['Participation', XP_O.part]].concat(sw ? [['Victory bonus', XP_O.win]] : []));
          if (xr) this.time.delayedCall(700, () => XPS.summary(xr));
        }
        this.time.delayedCall(900, () => {
          if (this.mpOver) return;
          if (decided) { this.mpSeriesShown = true; this.mpEndScreen(); }
          else {
            this.panel('MATCH ' + (m.round | 0) + ': ' + (draw ? 'DRAW' : won ? 'YOU WON' : oppName() + ' WON'), draw ? '#ffe38a' : won ? '#27e8ff' : '#ff6b81', 'PLAYER ' + SER.p + '  -  ' + SER.b + ' ' + oppName());
            this.mpWait = this.add.text(W / 2, 290, 'NEXT MATCH STARTING...', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '22px', color: '#ffe38a', stroke: '#101028', strokeThickness: 5 }).setOrigin(0.5).setDepth(31);
            this.mpPanelAt = this.time.now; this.mpTryNext();
          }
        });
      }
      mpTryNext() {                                                // go to the next round once its 'weapon' phase has arrived AND the result screen has been shown a moment
        if (!this.mpNextMsg || !this.mpPanelAt || this.mpLeaving) return;
        const wait = Math.max(0, 1800 - (this.time.now - this.mpPanelAt));
        this.mpLeaving = true; this.time.delayedCall(wait, () => BR.go('Arena'));
      }
      mpMatchEnd(m) {
        this.mpFinal = m; this.mpHalt();
        if (Array.isArray(m.scores)) { SER.p = m.scores[this.mySlot] | 0; SER.b = m.scores[1 - this.mySlot] | 0; this.refreshScore(); }
        if (m.reason && m.reason !== 'complete' && m.reason !== 'draw') { this.mpOver = true; this.mpSeriesShown = true; this.mpEndScreen(); return; }
        if (this.mpSeriesShown || this.time.now > 0) { this.mpSeriesShown = true; this.mpEndScreen(); }
      }
      mpRematchOpen(m) {
        this.mpReOpen = performance.now() + (+m.ms || 20000) - (performance.now() - (m._at || performance.now()));
        if (m.mine === true) this.mpReState = 'me'; else if (m.theirs === true) this.mpReState = 'them'; else if (this.mpReState === 'none') this.mpReState = 'open';
        if (this.mpSeriesShown) this.mpEndScreen();
      }
      mpRematchEnd(why) {
        this.mpOver = true; this.mpReOpen = null; this.mpReState = 'ended'; this.mpWhy = why; this.mpSeriesShown = true; this.mpHalt(); this.mpEndScreen();
      }
      // the final screen (series result) with the REMATCH and MENU buttons; rebuilt whenever its state changes
      mpEndScreen() {
        const slot = this.mySlot, fin = this.mpFinal, win = SER.p > SER.b, tie = SER.p === SER.b;
        const f = (size, color) => ({ fontFamily: 'Arial Black, Arial, sans-serif', fontSize: size, color, stroke: '#101028', strokeThickness: 6 });
        (this.mpEndObjs || []).forEach((o) => { try { o.destroy(); } catch (e) { /* ignore */ } });
        const before = new Set(this.children.list);
        let title = tie ? 'DRAW' : win ? 'SERIES VICTORY!' : 'SERIES DEFEAT', color = tie ? '#ffe38a' : win ? '#27e8ff' : '#ff6b81', sub = 'FINAL SCORE   PLAYER ' + SER.p + '  -  ' + SER.b + ' ' + oppName(), extra = '';
        if (fin && fin.reason === 'opponent_left') { title = 'OPPONENT LEFT'; color = '#ffb347'; sub = 'YOU WIN BY FORFEIT   ' + SER.p + '  -  ' + SER.b; }
        else if (fin && fin.reason === 'expired') { title = 'MATCH TIME LIMIT'; color = '#ffb347'; }
        this.add.rectangle(W / 2, H / 2, W, H, 0x050518, 0.6).setDepth(30);
        this.add.text(W / 2, 150, title, f('46px', color)).setOrigin(0.5).setDepth(31);
        this.add.text(W / 2, 214, sub, f('26px', '#ffffff')).setOrigin(0.5).setDepth(31);
        const st = this.mpReState;
        if (st === 'open') extra = 'REMATCH?';
        else if (st === 'me') extra = 'WAITING FOR ' + oppName() + ' TO ACCEPT...';
        else if (st === 'them') extra = oppName() + ' WANTS A REMATCH!';
        else if (st === 'ended') extra = ({ declined: oppName() + ' DECLINED THE REMATCH', you_declined: 'REMATCH CANCELLED', timeout: 'REMATCH TIME RAN OUT', left: oppName() + ' LEFT' })[this.mpWhy] || 'NO REMATCH';
        this.mpExtra = extra ? this.add.text(W / 2, 268, extra, f('20px', '#ffe38a')).setOrigin(0.5).setDepth(31) : null;
        this.mpTimer = this.add.text(W / 2, 298, '', f('16px', '#bcd7ff')).setOrigin(0.5).setDepth(31);
        plRelease();
        const canRe = st === 'open' || st === 'them';
        if (canRe) { this.button(W / 2 - 115, 350, 'REMATCH', 'blue', () => { XPS.hide(); this.mpReState = 'me'; this.mp.send({ t: 'rematch', accept: true }); this.mpEndScreen(); }); this.button(W / 2 + 115, 350, 'MENU', 'dark', () => BR.go('Lobby')); }
        else this.button(W / 2, 350, 'MENU', 'dark', () => BR.go('Lobby'));
        this.mpEndObjs = this.children.list.filter((o) => !before.has(o));
      }
      mpResume(m) {                                                // my connection came back: the server tells the exact state it kept for me
        const slot = this.mySlot;
        if (Array.isArray(m.health)) { this.player.hp = m.health[slot]; this.bot.hp = m.health[1 - slot]; }
        if (Array.isArray(m.scores)) { SER.p = m.scores[slot] | 0; SER.b = m.scores[1 - slot] | 0; this.refreshScore(); }
        if (this.state === 'fight' && Array.isArray(m.pos) && m.pos[slot] && isFinite(m.pos[slot].x)) this.player.body.reset(m.pos[slot].x, m.pos[slot].y);
        if (this.state === 'fight' && Array.isArray(m.pos) && m.pos[1 - slot] && isFinite(m.pos[1 - slot].x)) this.rs = { x: m.pos[1 - slot].x, y: m.pos[1 - slot].y, vx: 0, vy: 0, a: +m.pos[1 - slot].a || 0, g: true };
        this.mpDown = false; this.mpNetText(m.paused ? 'OPPONENT DISCONNECTED - WAITING FOR THEM...' : '');
      }
      mpConn(up) {                                                 // my own connection dropped / came back (the server holds the match for 10 s)
        this.mpDown = !up; this.mpNetText(up ? '' : 'CONNECTION LOST - RECONNECTING...'); if (!up) resetInput(this);
      }
      mpLeft(lost) {                                               // the connection could not be restored (or the server closed it): nothing is counted and the player is never left stuck
        if (this.mpGone) return; this.mpGone = true; this.mpOver = true; this.mpHalt();
        this.panel(lost ? 'CONNECTION LOST' : 'OPPONENT LEFT', '#ffb347', 'The match was ended. No result was recorded.');
        this.button(W / 2, 330, 'MENU', 'dark', () => BR.go('Lobby'));
      }
      mpTick(time) {                                               // small timers: 3-2-1 countdown, opponent-reconnect and rematch counters
        if (this.mpCd) {
          const n = Math.ceil((this.mpCd - performance.now()) / 1000);
          if (n >= 1 && n <= 3) { if (this.cdTxt.text !== String(n)) this.cdTxt.setText(String(n)); this.cdTxt.setVisible(true); } else this.cdTxt.setVisible(false);
        }
        if (this.mpPeerUntil) this.mpNetText('OPPONENT DISCONNECTED - WAITING ' + Math.max(0, Math.ceil((this.mpPeerUntil - time) / 1000)) + ' s...');
        if (this.mpReOpen && this.mpTimer && this.mpTimer.active) this.mpTimer.setText(Math.max(0, Math.ceil((this.mpReOpen - performance.now()) / 1000)) + ' s');
      }
      updateRemote(time) {
        this.mpTick(time);
        const b = this.bot, r = this.rs;
        if (this.state === 'fight' && b.alive && r) {
          b.x += (r.x - b.x) * 0.45; b.y += (r.y - b.y) * 0.45; b.body.reset(b.x, b.y); b.setVelocity(r.vx, r.vy); b.aim = r.a; b.remoteGround = r.g;
        }
        if (this.state === 'fight' && this.player.alive && !this.mpDown && time >= this.mpNext) {       // my position, ~20 times a second
          this.mpNext = time + 50; const p = this.player;
          this.mp.send({ t: 'state', x: Math.round(p.x), y: Math.round(p.y), vx: Math.round(p.body.velocity.x), vy: Math.round(p.body.velocity.y), a: +p.aim.toFixed(2), g: this.onGround(p) });
        }
      }
      platform(x, y, w, h, o) {
        o = o || {};
        const r = Math.min(o.r || 10, h / 2), L = x - w / 2, T = y - h / 2, g = this.add.graphics().setDepth(1);
        g.fillStyle(0x000000, 0.2); g.fillRoundedRect(L + 2, T + 6, w, h, r);                                  // soft shadow
        g.fillStyle(o.base || 0x4a4f78, 1); g.fillRoundedRect(L, T, w, h, r);
        g.fillStyle(o.low || 0x363a5c, 1); g.fillRoundedRect(L, T + h * 0.58, w, h * 0.42, { tl: 0, tr: 0, bl: r, br: r });   // shaded underside
        g.fillStyle(o.top || 0x6a72a8, 1); g.fillRoundedRect(L, T, w, h * 0.4, { tl: r, tr: r, bl: 0, br: 0 });               // lit top surface
        g.fillStyle(0x27e8ff, 1); g.fillRoundedRect(L + r * 0.7, T + 2, w - r * 1.4, 3, 1.5);                                 // neon edge line
        for (let rx = L + 16; o.kind !== 'ground' && rx < L + w - 10; rx += 30) { g.fillStyle(0x9aa3d8, 1); g.fillCircle(rx, T + h * 0.74, 1.5); }  // rivets
        g.lineStyle(3, OUT, 1); g.strokeRoundedRect(L, T, w, h, r);
        const z = this.add.rectangle(x, y, w, h, 0xffffff, 0); this.physics.add.existing(z, true); this.solids.add(z);   // collision = the visible rectangle
        this.rects.push({ l: L, r: L + w, t: T, b: T + h, kind: o.kind || 'plat' });
      }
      crate(x, y) {
        const g = this.add.graphics().setDepth(3), L = x - 20, T = y - 20;
        g.fillStyle(0x000000, 0.18); g.fillRoundedRect(L + 2, T + 4, 40, 40, 6);
        g.fillStyle(0xc98a47, 1); g.fillRoundedRect(L, T, 40, 40, 6);
        g.lineStyle(1.5, 0x9a6530, 1); [10, 20, 30].forEach((d) => g.lineBetween(L + 2, T + d, L + 38, T + d));
        g.fillStyle(0xd89a55, 1); g.fillRoundedRect(L + 4, T + 4, 32, 32, 3);
        g.lineStyle(2.5, 0x8a5a2a, 1); g.lineBetween(L + 6, T + 6, L + 34, T + 34); g.lineBetween(L + 34, T + 6, L + 6, T + 34);
        g.lineStyle(3, OUT, 1); g.strokeRoundedRect(L, T, 40, 40, 6);
        const z = this.add.rectangle(x, y, 40, 40, 0xffffff, 0); this.physics.add.existing(z, true); this.solids.add(z);
        this.rects.push({ l: L, r: L + 40, t: T, b: T + 40, kind: 'crate' });
      }
      buildNature() {
        this.solids = this.physics.add.staticGroup(); this.rects = [];
        MAPS.nature.solids.forEach(([l, t, w, h, kind]) => {          // one list -> collision body, bullet/robot rectangle and (in natureTextures) the painted rock
          const z = this.add.rectangle(l + w / 2, t + h / 2, w, h, 0xffffff, 0); this.physics.add.existing(z, true); this.solids.add(z);
          this.rects.push({ l, r: l + w, t, b: t + h, kind });
        });
        this.add.image(-40, 270, 'natFore').setOrigin(0, 0).setScale(0.5).setDepth(1);
        this.add.image(1, 1, 'natFade').setOrigin(0, 0).setPosition(-1100, 520).setDisplaySize(3200, 130).setDepth(1.6);
        [['natTreeA', 58, 450, 0], ['natTreeB', 908, 450, 900]].forEach(([k, x, y, dl]) => {      // big trees sway very gently (decor only: no collision)
          const o = k === 'natTreeA' ? 62 / 150 : 88 / 150, tr = this.add.image(x, y, k).setOrigin(o, 326 / 330).setScale(0.5).setDepth(0.9);
          this.tweens.add({ targets: tr, angle: { from: -1, to: 1 }, duration: 3600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: dl });
        });
        [[402, 316, 64], [429, 380, 120], [558, 316, 64], [531, 380, 120]].forEach(([x, y, h], i) => {   // cascade: centre ledge -> low ledge -> valley
          const w = this.add.tileSprite(x, y, 16, h, 'natWater').setOrigin(0.5, 0).setAlpha(0.92).setDepth(0.95);
          this.tweens.add({ targets: w, tilePositionY: -64, duration: 900, repeat: -1, delay: i * 120 });
        });
      }
      buildDesert() {
        this.solids = this.physics.add.staticGroup(); this.rects = [];
        MAPS.desert.solids.forEach(([l, t, w, h, kind]) => {
          const z = this.add.rectangle(l + w / 2, t + h / 2, w, h, 0xffffff, 0); this.physics.add.existing(z, true); this.solids.add(z);
          this.rects.push({ l, r: l + w, t, b: t + h, kind });
        });
        this.add.image(-40, 220, 'desFore').setOrigin(0, 0).setScale(0.5).setDepth(1);
        this.add.image(-1100, 520, 'desFade').setOrigin(0, 0).setDisplaySize(3200, 130).setDepth(1.6);
        for (let i = 0; i < 16; i++) {                                    // dust drifting on the wind: 16 tiny sprites on tweens, no particle system
          const m = this.add.image(Phaser.Math.Between(-60, 1020), Phaser.Math.Between(90, 490), 'dustMote').setDepth(2.5).setAlpha(0).setScale(Phaser.Math.FloatBetween(0.7, 1.7));
          this.tweens.add({ targets: m, x: m.x + Phaser.Math.Between(140, 280), y: m.y + Phaser.Math.Between(-30, 30), alpha: { from: 0, to: Phaser.Math.FloatBetween(0.35, 0.7) }, duration: Phaser.Math.Between(3200, 6200), yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: i * 230 });
        }
      }
      buildBunker() {
        this.solids = this.physics.add.staticGroup(); this.rects = [];
        MAPS.bunker.solids.forEach(([l, t, w, h, kind]) => {
          const z = this.add.rectangle(l + w / 2, t + h / 2, w, h, 0xffffff, 0); this.physics.add.existing(z, true); this.solids.add(z);
          this.rects.push({ l, r: l + w, t, b: t + h, kind });
        });
        this.add.image(-40, 200, 'bunFore').setOrigin(0, 0).setScale(1 / 1.5).setDepth(1);
        this.add.image(-1100, 520, 'bunFade').setOrigin(0, 0).setDisplaySize(3200, 130).setDepth(1.6);
        [130, 340, 480, 830].forEach((x, i) => {                         // warm halos under the working fluorescent lights; the second one flickers like an old tube
          const g = this.add.image(x, 92, 'bunGlow').setScale(2.6, 1.7).setDepth(0.5).setAlpha(0.55);
          if (i === 1) this.tweens.add({ targets: g, alpha: { from: 0.55, to: 0.2 }, duration: 90, yoyo: true, repeat: -1, repeatDelay: 1700, hold: 60, repeatRefresh: false });
        });
        [[297, 124], [663, 124]].forEach(([x, y], i) => {                 // yellow warning lamps in wire cages (slow blink)
          this.add.rectangle(x, y, 9, 9, 0x6a5a1a).setStrokeStyle(1.5, 0x16181a).setDepth(0.5);
          const a = this.add.image(x, y, 'bunAmber').setDepth(0.5).setAlpha(0.15);
          this.tweens.add({ targets: a, alpha: 0.75, duration: 700, yoyo: true, repeat: -1, hold: 300, delay: i * 350, ease: 'Sine.easeInOut' });
        });
        for (let i = 0; i < 10; i++) {                                    // dust floating in the light: 10 tiny sprites on tweens, no particle system
          const m = this.add.image(Phaser.Math.Between(40, 920), Phaser.Math.Between(110, 470), 'bunMote').setDepth(2.5).setAlpha(0).setScale(Phaser.Math.FloatBetween(0.6, 1.3));
          this.tweens.add({ targets: m, x: m.x + Phaser.Math.Between(-90, 90), y: m.y + Phaser.Math.Between(-24, 30), alpha: { from: 0, to: Phaser.Math.FloatBetween(0.25, 0.5) }, duration: Phaser.Math.Between(3600, 6800), yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: i * 300 });
        }
      }
      buildFrozen() {
        this.solids = this.physics.add.staticGroup(); this.rects = [];
        MAPS.frozen.solids.forEach(([l, t, w, h, kind]) => {
          const z = this.add.rectangle(l + w / 2, t + h / 2, w, h, 0xffffff, 0); this.physics.add.existing(z, true); this.solids.add(z);
          this.rects.push({ l, r: l + w, t, b: t + h, kind });
        });
        this.add.image(-40, 200, 'frzFore').setOrigin(0, 0).setScale(1 / 1.5).setDepth(1);
        this.add.image(-40, 0, 'frzTop').setOrigin(0, 0).setScale(1 / 1.25).setDepth(0.4);
        this.add.image(-1100, 520, 'frzFade').setOrigin(0, 0).setDisplaySize(3200, 130).setDepth(1.6);
        frozenFx(this);
      }
      buildArena() {
        this.solids = this.physics.add.staticGroup(); this.rects = [];
        this.platform(480, 520, W, 40, { r: 8, base: 0x3b3358, low: 0x2e2848, top: 0x5a4a8a, kind: 'ground' });
        this.platform(240, 380, 200, 24); this.platform(720, 380, 200, 24); this.platform(480, 270, 200, 24);
        this.platform(480, 470, 110, 60, { r: 12, base: 0x3f4470, low: 0x2b2f50, top: 0x59608f, kind: 'bunker' });
        this.add.rectangle(480, 487, 28, 30, OUT).setDepth(3); this.add.rectangle(480, 462, 90, 4, 0xff8a1f).setDepth(3);
        [[455, 453], [505, 453]].forEach(([x, y]) => this.add.rectangle(x, y, 10, 6, 0x27e8ff).setDepth(3));
        const glow = this.add.circle(480, 440, 22, 0xff8a1f, 0.18).setDepth(3);
        this.tweens.add({ targets: glow, alpha: 0.05, scale: 1.4, duration: 900, yoyo: true, repeat: -1 });
        this.crate(250, 480); this.crate(710, 480);
      }
      makeFighter(x, id) {
        const s = this.physics.add.sprite(x, this.spawnY, 'blank').setVisible(false);
        s.setCollideWorldBounds(true).setDragX(P.drag).setMaxVelocity(P.maxSpeed, 900);
        s.rig = makeRig(this, id, 'pistol', 1, 5); s.shadow = this.add.ellipse(x, 500, 26, 8, 0x000000, 0.3).setDepth(4);
        s.id = id; s.hp = P.health; s.alive = true; s.aim = 0; s.rot = 0; s.blinkOff = Phaser.Math.Between(0, 3000); s.hurtUntil = 0; s.groundY = 500;
        return s;
      }
      spawn(f, x, weapon) {
        f.hp = P.health; f.alive = true; f.invulUntil = this.time.now + 1200; f.rot = 0; f.pose = ''; f.hurtUntil = 0;
        f.wk = weapon; f.ammo = WEAPONS[weapon].mag; f.reloadUntil = 0; f.lastShot = 0; f.rig.setWeapon(weapon); f.rig.tint(false); f.rig.setAlpha(1);
        f.setPosition(x, this.spawnY).setVelocity(0, 0).setAcceleration(0, 0);
        const isP = f === this.player; this.icons[isP ? 0 : 1].setTexture('w_' + weapon);
        if (!isP) this.botLabel.setText(oppName());
      }
      buildHud() {
        this.hud = this.add.graphics().setDepth(10); const ring = this.add.graphics().setDepth(10);
        [[34, 0x27e8ff], [W - 34, 0xff8a1f]].forEach(([x, c]) => { ring.fillStyle(0x1b1f45, 1); ring.fillCircle(x, 34, 24); ring.lineStyle(3, c, 1); ring.strokeCircle(x, 34, 24); });
        this.add.image(34, 38, 'h' + lookId() + 'n').setScale(0.27).setDepth(11); this.add.image(W - 34, 38, 'hRn').setScale(0.27).setFlipX(true).setDepth(11);
        const label = { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '13px', color: '#ffffff', stroke: '#101028', strokeThickness: 4 };
        this.add.text(66, 4, (S.name || 'PLAYER').toUpperCase(), label).setDepth(11);
        this.botLabel = this.add.text(W - 66, 4, oppName(), label).setOrigin(1, 0).setDepth(11);
        this.pHp = this.add.text(66 + 122, 32, '', { ...label, fontSize: '11px', strokeThickness: 3 }).setOrigin(0.5, 0.5).setDepth(12);
        this.bHp = this.add.text(W - 66 - 122, 32, '', { ...label, fontSize: '11px', strokeThickness: 3 }).setOrigin(0.5, 0.5).setDepth(12);
        this.icons = [this.add.image(66, 58, 'w_pistol').setOrigin(0, 0.5).setScale(0.28).setDepth(11), this.add.image(W - 66, 58, 'w_pistol').setOrigin(1, 0.5).setScale(0.28).setDepth(11)];
        const am = { ...label, fontSize: '12px', color: '#ffe38a', strokeThickness: 3 };
        this.pAmmo = this.add.text(66 + 80, 58, '', am).setOrigin(0, 0.5).setDepth(11); this.bAmmo = this.add.text(W - 66 - 80, 58, '', am).setOrigin(1, 0.5).setDepth(11);
        this.cache = {};
        // Scoreboard: MATCH n OF 3 (top centre) + separate PLAYER / ROBOT score boxes under each fighter's info
        const sg = this.add.graphics().setDepth(10), BW = 112, BH = 46, BY = 86;
        const box = (x, c) => {
          sg.fillStyle(0x000000, 0.4); sg.fillRoundedRect(x + 2, BY + 3, BW, BH, 10);
          sg.fillStyle(0x0d0f16, 0.94); sg.fillRoundedRect(x, BY, BW, BH, 10);
          sg.fillStyle(0xffffff, 0.05); sg.fillRoundedRect(x + 2, BY + 2, BW - 4, BH / 2 - 2, { tl: 8, tr: 8, bl: 2, br: 2 });
          sg.lineStyle(2, c, 0.95); sg.strokeRoundedRect(x, BY, BW, BH, 10); sg.fillStyle(c, 1); sg.fillRoundedRect(x + 8, BY, BW - 16, 3, 2);
        };
        box(14, 0x27e8ff); box(W - 14 - BW, 0xff8a1f);
        const cap = (x, t, c) => this.add.text(x, BY + 9, t, { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '10px', color: c, letterSpacing: 1 }).setOrigin(0, 0.5).setDepth(11);
        cap(14 + 10, 'PLAYER', '#27e8ff'); cap(W - 14 - BW + 10, oppName().slice(0, 9), '#ff9a3c');
        const num = (x) => this.add.text(x, BY + 29, '0', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '30px', color: '#ffffff', stroke: '#000000', strokeThickness: 3 }).setOrigin(1, 0.5).setDepth(11);
        this.pScoreTx = num(14 + BW - 12); this.bScoreTx = num(W - 14 - 12);
        const mg = this.add.graphics().setDepth(10); mg.fillStyle(0x0d0f16, 0.9); mg.fillRoundedRect(W / 2 - 58, 90, 116, 24, 12); mg.lineStyle(2, 0x3a4468, 1); mg.strokeRoundedRect(W / 2 - 58, 90, 116, 24, 12);
        this.serText = this.add.text(W / 2, 102, '', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '13px', color: '#ffe38a', letterSpacing: 1 }).setOrigin(0.5).setDepth(11);
        this.refreshScore();
      }
      refreshScore() {
        this.serText.setText('MATCH ' + SER.match + ' OF 3'); this.pScoreTx.setText(String(SER.p)); this.bScoreTx.setText(String(SER.b));
      }

      onGround(f) { return f.remote ? !!f.remoteGround : f.body.blocked.down || f.body.touching.down; }
      impact(x, y, color) {
        const r = this.add.circle(x, y, 3, 0xffffff, 0).setStrokeStyle(2, color).setDepth(8);
        this.tweens.add({ targets: r, scale: 3.5, alpha: 0, duration: 220, onComplete: () => r.destroy() });
        for (let i = 0; i < 4; i++) {
          const c = this.add.circle(x, y, 2.5, color).setDepth(8);
          this.tweens.add({ targets: c, x: x + Phaser.Math.Between(-22, 22), y: y + Phaser.Math.Between(-22, 22), alpha: 0, duration: 240, onComplete: () => c.destroy() });
        }
      }
      boom(bl) { if (bl && bl.isRocket && !bl.boomed) { bl.boomed = true; AUD.sfx('rocketHit', () => beep(80, 0.25, 'sawtooth', 0.12), 'b2', undefined, bl.owner === this.player ? S.myVol : S.enemyVol); } }   // rocket impact sound (once per rocket)
      // Laser beam geometry: from the gun muzzle along the aim, ending at the first wall / solid or at the first fighter it touches.
      beamCalc(f) {
        const w = WEAPONS.laser, a = f.aim, x0 = f.rig.mx, y0 = f.rig.my, sx = f.body.center.x, sy = f.body.center.y - 6;
        const x1 = x0 + Math.cos(a) * w.range, y1 = y0 + Math.sin(a) * w.range, o = { x0, y0, x1: x0, y1: y0, hitF: null };
        if (this.segHitSolid(sx, sy, x0, y0, 0) !== null) return o;                          // muzzle inside a wall: nothing comes out
        let tw = this.segHitSolid(x0, y0, x1, y1, 0); if (tw === null) tw = 1;
        let tf = null, hit = null;
        for (const g of [this.player, this.bot]) { if (g === f || !g.alive) continue; const t = this.segHitBody(g, x0, y0, x1, y1, 0); if (t !== null && t < tw && (tf === null || t < tf)) { tf = t; hit = g; } }
        const te = tf !== null ? tf : tw; o.x1 = x0 + (x1 - x0) * te; o.y1 = y0 + (y1 - y0) * te; o.hitF = hit; return o;
      }
      // Draws (and sounds) the beam of every fighter that is holding a laser: one straight red line, bright core + soft glow. Cheap: 4 strokes per beam, one Graphics object.
      drawBeams(time) {
        if (!this.beamG || !this.beamG.scene || !this.beamG.active) this.beamG = this.add.graphics().setDepth(7);   // the scene object is reused on every restart (next round / match), which destroys the old Graphics: make a fresh one
        const g = this.beamG; g.clear();
        for (const f of [this.player, this.bot]) {
          const k = f === this.player ? 'p' : 'b';
          const on = f.wk === 'laser' && f.alive && this.state === 'fight' && (f === this.player ? !!f.beamOn : performance.now() < (f.beamUntil || 0));
          if (on) {
            const o = this.beamCalc(f);
            if (o.x1 !== o.x0 || o.y1 !== o.y0) {
              g.lineStyle(14, 0xff1a1a, 0.2); g.lineBetween(o.x0, o.y0, o.x1, o.y1);
              g.lineStyle(8, 0xff2a2a, 0.4); g.lineBetween(o.x0, o.y0, o.x1, o.y1);
              g.lineStyle(4, 0xff2020, 1); g.lineBetween(o.x0, o.y0, o.x1, o.y1);
              g.lineStyle(1.6, 0xffc8c8, 0.95); g.lineBetween(o.x0, o.y0, o.x1, o.y1);
              g.fillStyle(0xff4040, 0.5); g.fillCircle(o.x1, o.y1, 4 + (time % 90) / 30); g.fillStyle(0xffffff, 0.8); g.fillCircle(o.x1, o.y1, 1.6);
            }
          }
          if (on !== !!f.laserSnd) { f.laserSnd = on; AUD.laser(k, on, f === this.player ? S.myVol : S.enemyVol); }   // looping sound only while the beam is on
        }
      }
      canFire(f, t) { return f.alive && this.state === 'fight' && !f.reloadUntil && f.ammo > 0 && t - f.lastShot >= WEAPONS[f.wk].interval; }
      reload(f, t) { if (f.reloadUntil || f.ammo >= WEAPONS[f.wk].mag) return; f.reloadUntil = t + WEAPONS[f.wk].reload; if (this.mp && f === this.player) this.mp.send({ t: 'reload' }); const rk = f === this.player ? 'p' : 'b', wait = (AUD.busy[rk] || 0) - performance.now(); if (wait > 0) AUD.later(() => AUD.sfx('reload', null, rk), wait); else AUD.sfx('reload', null, rk); }
      fire(f, t) {
        const w = WEAPONS[f.wk]; f.lastShot = t; f.ammo--; f.rig.kick();
        const fid = this.mp && f === this.player ? ++this.mpFid : 0; if (fid) this.mp.send({ t: 'fire', seq: fid, x: Math.round(f.x), y: Math.round(f.y), a: +f.aim.toFixed(3) });   // online: the server checks every shot (rate, ammo, reload)
        if (f.wk === 'laser') {                                                // beam tick: no projectile. The beam itself is drawn every frame (drawBeams); this applies one damage tick
          f.beamUntil = performance.now() + w.interval + 90;                   // (an online opponent's beam stays visible while its ticks keep arriving)
          const bm = this.beamCalc(f);
          if (bm.hitF && this.state === 'fight' && !(this.mp && f !== this.player)) this.onHit({ isBullet: true, active: true, owner: f, dmg: w.dmg, fid, beam: true, destroy() {}, body: null }, bm.hitF);
          if (f.ammo <= 0) this.reload(f, t + w.interval);                     // the last 100 ms tick still belongs to the 3 s; the 4 s recharge starts when the beam ends
          return;
        }
        const sx = f.body.center.x, sy = f.body.center.y - 6, tb = this.segHitSolid(sx, sy, f.rig.mx, f.rig.my, 0);   // shooter's chest -> muzzle
        if (tb !== null) this.impact(sx + (f.rig.mx - sx) * tb, sy + (f.rig.my - sy) * tb, 0xffee55);                      // muzzle is inside/behind a wall: the shot hits it
        else for (let i = 0; i < w.pellets; i++) {
          const a = f.aim + Phaser.Math.FloatBetween(-w.spread, w.spread);
          const b = this.bullets.create(f.rig.mx, f.rig.my, f.wk === 'rocket' ? 'rocketproj' : f.wk === 'laser' ? 'laserproj' : f.wk === 'flame' ? 'flameproj' : 'bullet').setDepth(7).setOrigin(0.7, 0.5).setScale(f.wk === 'rocket' ? 0.9 : f.wk === 'sniper' ? 0.6 : f.wk === 'shotgun' ? 0.38 : f.wk === 'laser' ? 0.8 : f.wk === 'flame' ? 0.9 : f.wk === 'viper' ? 0.34 : 0.45).setRotation(a);
          if (f.wk === 'viper') b.setTint(0x9dff9d); else if (f.wk === 'flame') { b.setBlendMode(Phaser.BlendModes.ADD); b.setScale(0.5); this.tweens.add({ targets: b, scale: 1.25, alpha: 0.15, duration: Math.max(60, (w.range / w.speed) * 1000), ease: 'Quad.easeOut' }); }
          if (f.wk === 'rocket') b.isRocket = true;
          b.isBullet = true; b.owner = f; b.fid = fid; b.born = t; b.dmg = w.dmg; b.px = f.rig.mx; b.py = f.rig.my; b.life = (w.range / w.speed) * 1000;
          b.body.setAllowGravity(false); b.body.setCircle(6, 22, 2); b.setVelocity(Math.cos(a) * w.speed, Math.sin(a) * w.speed);
        }
        // controlled firing effects: an ejected casing and a small smoke puff (both short-lived)
        const dir = Math.cos(f.aim) >= 0 ? 1 : -1, gx = f.rig.gun.x, gy = f.rig.gun.y;
        const cs = f.wk === 'shotgun' ? [4, 2.6, 0xd23a3a] : [3, 1.6, 0xffd23b];
        const cas = this.add.rectangle(gx, gy - 1, cs[0], cs[1], cs[2]).setDepth(8).setVisible(f.wk !== 'rocket' && f.wk !== 'laser' && f.wk !== 'flame');
        this.tweens.add({ targets: cas, x: gx - dir * Phaser.Math.Between(6, 14), y: gy + Phaser.Math.Between(10, 18), angle: Phaser.Math.Between(120, 360), alpha: 0.1, duration: 420, ease: 'Quad.easeIn', onComplete: () => cas.destroy() });
        const sm = this.add.circle(f.rig.mx, f.rig.my, 2.5, 0xdfe6f5, 0.4).setDepth(8);
        this.tweens.add({ targets: sm, scale: 3, alpha: 0, y: f.rig.my - 8, duration: 300, onComplete: () => sm.destroy() });
        const fk = f === this.player ? 'p' : 'b';                              // weapon sound -> generic shoot.ogg -> old beep (only one of them plays)
        const fv = f === this.player ? S.myVol : S.enemyVol;   // enemy/robot firing level comes from SETTINGS (default 50%)
        if (f.wk === 'flame') { f.flameAt = performance.now(); AUD.flame(fk, true, fv); }
        else if (AUD.sfx(f.wk, null, fk, undefined, fv)) {
          if (f.wk === 'shotgun' && AUDIO_SHOTGUN.double) {
            AUD.busy[fk] = performance.now() + AUDIO_SHOTGUN.delay + 350;
            AUD.later(() => { if (this.state === 'fight') AUD.sfx('shotgun', null, fk + '2', AUDIO_SHOTGUN.vol2, fv); }, AUDIO_SHOTGUN.delay);
          }
        } else AUD.sfx('shoot', () => { const s = SFX[f.wk]; beep(s[0], s[1], s[2]); }, fk, undefined, fv);
        if (f.ammo <= 0) this.reload(f, t);
      }
      onHit(a, b) {
        const bl = a.isBullet ? a : b, tg = a.isBullet ? b : a;
        if (!bl.active || bl.owner === tg) return;
        if (bl.px !== undefined) {                                   // blocked if a solid is crossed before the fighter on this step's path
          const bx = bl.body.center.x, by = bl.body.center.y, tw = this.segHitSolid(bl.px, bl.py, bx, by, 2);
          if (tw !== null) { const tf = this.segHitBody(tg, bl.px, bl.py, bx, by, 2); if (tf === null || tw <= tf) { this.impact(bl.px + (bx - bl.px) * tw, bl.py + (by - bl.py) * tw, 0xffee55); this.boom(bl); bl.destroy(); return; } }
        }
        if (this.state !== 'fight' || !tg.alive || this.time.now < tg.invulUntil) return;
        if (this.mp) {                                               // online: damage is decided by the SERVER. My own bullet reaching the other player is reported as a claim;
          if (bl.owner === this.player && tg === this.bot && bl.fid) this.mp.send({ t: 'hit', seq: bl.fid, n: 1 });   // the server checks it (did I fire it, in range, in time?) and sends back the new health
          this.boom(bl); bl.destroy(); this.impact(tg.x, tg.y - 6, 0xff5577); return;
        }
        this.boom(bl); bl.destroy(); tg.hp = Math.max(0, tg.hp - bl.dmg * (tg === this.player && !this.mp ? 1 - armorOf(S.look) / 100 : 1)); if (tg === this.player) { if (!AUD.sfx(gl() === 'F' ? 'damageF' : 'damageM', null, 'p', undefined, S.damageVol)) AUD.sfx('damage', () => beep(120, 0.08, 'triangle', 0.08), 'p', undefined, S.damageVol); } else beep(120, 0.08, 'triangle', 0.08);
        this.impact(tg.x, tg.y - 6, 0xff5577); tg.hurtUntil = this.time.now + 260;
        tg.rig.tint(true); this.time.delayedCall(80, () => tg.rig && tg.rig.tint(false));
        if (tg === this.player) this.cameras.main.shake(90, 0.004);
        const showTx = !bl.beam || this.time.now - (tg.beamTx || 0) >= 300; if (showTx && bl.beam) tg.beamTx = this.time.now;   // laser ticks: floating number only every 300 ms (light on low-end phones)
        if (showTx) {
          const t = this.add.text(tg.x, tg.y - 36, '-' + bl.dmg, { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '16px', color: '#ff5577', stroke: '#101028', strokeThickness: 4 }).setOrigin(0.5).setDepth(12);
          this.tweens.add({ targets: t, y: t.y - 30, alpha: 0, duration: 600, onComplete: () => t.destroy() });
        }
        if (tg.hp <= 0) {
          tg.alive = false; tg.setAcceleration(0, 0);
          const dir = Math.cos(tg.aim) >= 0 ? 1 : -1;
          this.tweens.add({ targets: tg, rot: -dir * 1.45, duration: 380, ease: 'Quad.easeIn' });
          for (let i = 0; i < 10; i++) { const c = this.add.circle(tg.x, tg.y, Phaser.Math.Between(2, 5), [0xffee55, 0xff8a1f, 0xff5577][i % 3]).setDepth(8); this.tweens.add({ targets: c, x: tg.x + Phaser.Math.Between(-60, 60), y: tg.y + Phaser.Math.Between(-60, 30), alpha: 0, duration: 450, onComplete: () => c.destroy() }); }
          this.cameras.main.shake(180, 0.006);
          this.endRound(tg === this.bot);
        }
      }
      endRound(playerWon) {
        if (this.state !== 'fight') return;
        this.state = 'over'; BR.over = true; AUD.run(false); AUD.flameOff();
        if (SER.counted[SER.match]) return;                       // a match is only ever counted once, however often this is triggered
        SER.counted[SER.match] = true;
        AUD.musicSet(null); AUD.sfx(playerWon ? 'victory' : 'defeat');       // match music stops, then the result sound plays once
        if (playerWon) SER.p++; else SER.b++;
        this.refreshScore();   // keep the on-screen score current
        S.stats.matches++;
        if (playerWon) { S.stats.wins++; if (this.player.wk === 'sniper') S.stats.sniperWins++; } else S.stats.losses++;
        if (playerWon && S.difficulty === 'impossible' && !BR.mpMap && MAPS[this.mapId] && MAP_IDS.includes(this.mapId) && !S.rocketMaps[this.mapId]) {   // achievement: robot beaten on IMPOSSIBLE on this map
          const wasRk = rocketUnlocked(); S.rocketMaps[this.mapId] = true;
          if (rocketUnlocked() && !wasRk) this.time.delayedCall(1800, () => XPS.banner('ROCKET LAUNCHER UNLOCKED', 'Special reward: 4 IMPOSSIBLE wins on 4 different maps. Pick it in weapon selection (Play vs Robot).')); else if (!wasRk) toast('ACHIEVEMENT: IMPOSSIBLE cleared on ' + MAPS[this.mapId].name + ' (' + rocketDone() + '/' + ROCKET_NEED + ' maps for the Rocket Launcher)');
        }
        save(); (playerWon ? this.player : this.bot).pose = 'win';
        const done = SER.p >= 2 || SER.b >= 2;                    // first to 2 wins ends the series immediately
        if (done) {                                               // XP is paid ONCE, for the whole series, and only now (never per round); the id makes a repeated trigger pay nothing
          const sw = SER.p > SER.b;
          const xr = XPS.reward('r' + SER.sid, [['Match completed', XP_R.done]].concat(sw ? [['Victory bonus', XP_R.win]].concat(XP_R.tier[S.difficulty] ? [[(DIFFS[S.difficulty] ? DIFFS[S.difficulty].name : String(S.difficulty).toUpperCase()) + ' difficulty', XP_R.tier[S.difficulty]]] : []) : []));
          if (xr) this.time.delayedCall(700, () => XPS.summary(xr));
        }
        this.time.delayedCall(900, () => { if (done) this.showSeriesEnd(); else this.showTransition(playerWon); });
      }
      panel(title, titleColor, sub) {
        const f = (size, color) => ({ fontFamily: 'Arial Black, Arial, sans-serif', fontSize: size, color, stroke: '#101028', strokeThickness: 6 });
        this.add.rectangle(W / 2, H / 2, W, H, 0x050518, 0.6).setDepth(30);
        this.add.text(W / 2, 150, title, f('46px', titleColor)).setOrigin(0.5).setDepth(31);
        this.add.text(W / 2, 214, sub, f('26px', '#ffffff')).setOrigin(0.5).setDepth(31);
      }
      // Short screen between matches: shows this match's result and the series score, then starts the next match
      showTransition(playerWon) {
        const score = 'PLAYER ' + SER.p + '  -  ' + SER.b + ' ' + oppName();
        this.panel('MATCH ' + SER.match + ': ' + (playerWon ? 'YOU WON' : oppName() + ' WON'), playerWon ? '#27e8ff' : '#ff6b81', score);
        const nxt = this.add.text(W / 2, 290, '', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '22px', color: '#ffe38a', stroke: '#101028', strokeThickness: 5 }).setOrigin(0.5).setDepth(31);
        let n = 3; nxt.setText('MATCH ' + (SER.match + 1) + ' STARTS IN ' + n);
        this.time.addEvent({ delay: 1000, repeat: 2, callback: () => { n--; if (n > 0) nxt.setText('MATCH ' + (SER.match + 1) + ' STARTS IN ' + n); else { SER.match++; BR.go('Arena'); } } });
      }
      // Final screen once either side has 2 wins
      showSeriesEnd() {
        const win = SER.p > SER.b;
        this.panel(win ? 'SERIES VICTORY!' : 'SERIES DEFEAT', win ? '#27e8ff' : '#ff6b81', 'FINAL SCORE   PLAYER ' + SER.p + '  -  ' + SER.b + ' ' + oppName());
        SER.active = false;                                       // the next Play / PLAY AGAIN starts a fresh series
        plRelease();                                              // the cursor is needed for PLAY AGAIN / MENU
        if (this.mp) this.button(W / 2, 330, 'MENU', 'dark', () => BR.go('Lobby'));   // a rematch needs both players: back to the lobby to queue again
        else { this.button(W / 2 - 115, 330, 'PLAY AGAIN', 'blue', () => BR.go('Arena')); this.button(W / 2 + 115, 330, 'MENU', 'dark', () => BR.go('Lobby')); }
      }
      // Premium victory-screen button: kind 'blue' (PLAY AGAIN) or 'dark' (MENU); same size, rounded, depth, hover / press animation
      button(x, y, text, kind, cb) {
        const BWd = 210, BHt = 64, blue = kind === 'blue', acc = blue ? 0x27e8ff : 0xff8a1f;
        const c = this.add.container(x, y).setDepth(31), g = this.add.graphics();
        const draw = (st) => {                                     // st: 0 normal, 1 hover, 2 pressed
          g.clear(); const dy = st === 2 ? 2 : 0;
          g.fillStyle(0x000000, st === 2 ? 0.3 : 0.5); g.fillRoundedRect(-BWd / 2 + 2, -BHt / 2 + 6 - dy, BWd, BHt, 16);
          g.fillStyle(blue ? (st ? 0x1556c8 : 0x0f3f9e) : (st ? 0x2c303c : 0x1f222b), 1); g.fillRoundedRect(-BWd / 2, -BHt / 2 + dy, BWd, BHt, 16);
          g.fillStyle(blue ? 0x070d22 : 0x0d0f14, 1); g.fillRoundedRect(-BWd / 2, dy, BWd, BHt / 2, { tl: 0, tr: 0, bl: 16, br: 16 });
          g.fillStyle(0xffffff, st === 1 ? 0.16 : 0.1); g.fillRoundedRect(-BWd / 2 + 4, -BHt / 2 + 3 + dy, BWd - 8, 10, 8);
          g.lineStyle(st === 1 ? 4 : 3, acc, st === 1 ? 1 : 0.85); g.strokeRoundedRect(-BWd / 2, -BHt / 2 + dy, BWd, BHt, 16);
          g.fillStyle(acc, 1); g.fillRoundedRect(-BWd / 2 + 22, BHt / 2 - 6 + dy, BWd - 44, 3, 2);
        };
        draw(0);
        const t = this.add.text(0, 0, text, { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '23px', color: '#ffffff', stroke: '#05070d', strokeThickness: 4, letterSpacing: 1 }).setOrigin(0.5);
        c.add([g, t]); c.setSize(BWd, BHt); c.setInteractive({ useHandCursor: true });
        const to = (sc, st) => { draw(st); this.tweens.killTweensOf(c); this.tweens.add({ targets: c, scale: sc, duration: 110, ease: 'Sine.easeOut' }); };
        c.on('pointerover', () => to(1.05, 1)); c.on('pointerout', () => to(1, 0)); c.on('pointerdown', () => to(0.96, 2)); c.on('pointerup', cb);
      }

      update(time, delta) {
        const ptr = this.input.activePointer; ptr.updateWorldPoint(this.cameras.main);
        for (const f of [this.player, this.bot]) if (f.reloadUntil && time >= f.reloadUntil) { f.ammo = WEAPONS[f.wk].mag; f.reloadUntil = 0; }
        this.updatePlayer(time, ptr); if (this.mp) this.updateRemote(time); else this.updateBot(time);
        if (this.state === 'fight') this.separateBodies();
        for (const f of this.mp ? [this.player] : [this.player, this.bot]) this.recover(f);
        for (const b of this.bullets.getChildren().slice()) if (time - b.born > b.life || b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20) b.destroy();
        for (const f of [this.player, this.bot]) { if (f.flameAt && (performance.now() - f.flameAt > 140 || f.reloadUntil || !f.alive || this.state !== 'fight')) { f.flameAt = 0; AUD.flame(f === this.player ? 'p' : 'b', false); } }
        this.drawBeams(time);
        for (const f of [this.player, this.bot]) this.animate(f, time, delta);
        if (this.tags) this.updTags();
        if (this.state === 'fight' && !paused && !document.hidden && !(this.mp && (this.mpDown || this.mpPeerUntil || this.mpGone || this.mpOver))) XPS.tick(); else XPS.last = 0;   // 1 XP per minute of live play; any other state (menu, pause, weapon screen, disconnect) stops and restarts the clock
        this.drawHud(time);
      }
      mkTags() {       // online only: a small name label above each fighter (mine: YOU + my name + level, in cyan; the opponent's real name + level, in orange)
        const st = (c, bg) => ({ fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '11px', color: c, backgroundColor: bg, padding: { x: 5, y: 2 }, resolution: 2 });
        this.tags = [this.add.text(0, 0, '', st('#27e8ff', 'rgba(6,34,52,0.88)')).setOrigin(0.5, 1).setDepth(9), this.add.text(0, 0, '', st('#ff9a3c', 'rgba(52,24,6,0.88)')).setOrigin(0.5, 1).setDepth(9)];
        this.tagTxt = ['', ''];
      }
      updTags() {
        const fs = [this.player, this.bot], o = BR.mpOpponent;
        const txt = [ 'YOU \u00b7 ' + (S.name || 'PLAYER').toUpperCase() + '  LV ' + xpLevel(S.xp), oppName() + (o && o.lvl ? '  LV ' + o.lvl : '') ];
        for (let i = 0; i < 2; i++) { const t = this.tags[i], f = fs[i]; if (this.tagTxt[i] !== txt[i]) { this.tagTxt[i] = txt[i]; t.setText(txt[i]); } t.setVisible(!!f.alive); t.setPosition(Math.round(f.x), Math.round(f.y) - 54); }
      }
      animate(f, time, delta) {
        const ground = this.onGround(f); if (ground) f.groundY = f.body.bottom;
        if (f === this.player) { if (ground && f.airVy > 170 && this.state === 'fight') AUD.sfx('landing', null, 'p'); f.airVy = ground ? 0 : Math.max(f.airVy || 0, f.body.velocity.y); }
        const head = !f.alive || time < f.hurtUntil ? 'h' : f.pose === 'win' ? 'w' : ((time + f.blinkOff) % 3400 < 130 ? 'b' : 'n');
        f.rig.update(f.x, f.y, { aim: f.aim, vx: f.body.velocity.x, vy: f.body.velocity.y, ground, t: time, dt: delta, rot: f.rot, pose: f.pose, dead: !f.alive, hideGun: !f.alive, head, reload: f.reloadUntil ? 1 - (f.reloadUntil - time) / WEAPONS[f.wk].reload : 0 });
        f.shadow.setPosition(f.x, f.groundY + 1).setAlpha(ground ? 0.32 : 0.16).setScale(ground ? 1 : 0.75);
      }
      updatePlayer(time, ptr) {
        const p = this.player, k = this.keys, ground = this.onGround(p), live = p.alive && this.state === 'fight';
        let dir = 0;
        if (live) dir = ((k.D.isDown || k.RIGHT.isDown || T.right) ? 1 : 0) - ((k.A.isDown || k.LEFT.isDown || T.left) ? 1 : 0);
        if (isTouch) { const tch = live && !(k.D.isDown || k.RIGHT.isDown || k.A.isDown || k.LEFT.isDown) && (T.left || T.right); p.body.maxVelocity.x = tch ? P.maxSpeed * Math.max(0.2, T.mx) : P.maxSpeed; }   // touch: a half push runs at about half speed
        p.setAccelerationX(dir * (ground ? P.accel : P.airAccel));
        AUD.run(live && !paused && ground && dir !== 0 && Math.abs(p.body.velocity.x) > 30);   // running sound only while actually running on the ground (not idle, airborne, dead, paused or between rounds)
        const jump = Phaser.Input.Keyboard.JustDown(k.W) | Phaser.Input.Keyboard.JustDown(k.SPACE) | Phaser.Input.Keyboard.JustDown(k.UP) | T.jumpEdge; T.jumpEdge = false;
        if (live && ground && jump) { p.setVelocityY(-P.jump); AUD.sfx('jump', null, 'p'); }
        if (!p.alive) return;
        const tg = (isTouch || !M.has) ? [this.bot.x, this.bot.y] : worldPointer(this);
        p.aim = (isTouch && T.aimAng !== null) ? T.aimAng : Phaser.Math.Angle.Between(p.x - 0, p.y - 19, tg[0], tg[1]);
        if (live && (Phaser.Input.Keyboard.JustDown(k.R) || T.reloadEdge)) this.reload(p, time);
        T.reloadEdge = false;
        if (M.latch && performance.now() - M.latchAt > 200) M.latch = false;      // a click that could not fire (cooldown/reload) expires
        const held = live && (T.fire || T.afire || (!isTouch && M.down));
        if (p.wk === 'laser') {
          // Laser beam: damage/battery tick every 100 ms on a fixed clock (not tied to the frame rate), so 30 ticks = exactly 3 s of beam on any device.
          const iv = WEAPONS.laser.interval; let n = 0; const mx = this.mp ? 1 : 3;                 // online: at most one tick per frame (the server rate-limits shots)
          if (held && p.alive && this.state === 'fight' && !p.reloadUntil && p.ammo > 0) {
            if (time - p.lastShot > iv * 3) p.lastShot = Math.max(p.lastShot, time - iv);          // after a stall, do not "pay back" a long backlog of ticks
            if (!p.beamPrev) { if (time - p.lastShot >= iv) { this.fire(p, time); n = 1; } }       // press: the first tick is immediate, but re-pressing can never beat the 100 ms tick clock
            else while (n < mx && p.ammo > 0 && !p.reloadUntil && time - p.lastShot >= iv) { this.fire(p, p.lastShot + iv); n++; }
          }
          p.beamOn = held && p.alive && ((p.ammo > 0 && !p.reloadUntil) || (p.ammo <= 0 && time - p.lastShot < iv));   // releasing fire ends the beam at once
          p.beamPrev = p.beamOn;
        } else {
          p.beamOn = false; p.beamPrev = false;
          if (live && (T.fire || T.afire || (!isTouch && (M.down || M.latch))) && this.canFire(p, time)) { this.fire(p, time); M.latch = false; }
        }
      }
      // ---- Projectile collision (same solid list that the platforms, crates, bunker and ground are built from) ----
      // Earliest point (0..1) where a path touches any solid arena object, or null. Decorative background is never in this list.
      segHitSolid(x0, y0, x1, y1, pad) {
        let best = null;
        for (const r of this.rects) { const t = segBox(x0, y0, x1, y1, r.l, r.r, r.t, r.b, pad || 0); if (t !== null && (best === null || t < best)) best = t; }
        return best;
      }
      segHitBody(f, x0, y0, x1, y1, pad) { const b = f.body; return segBox(x0, y0, x1, y1, b.left, b.right, b.top, b.bottom, pad || 0); }
      // Runs on every physics step: checks each bullet's whole path since the last step, so nothing can skip through a thin
      // object at any speed. A fighter hit earlier on the same path still counts; otherwise the solid object wins.
      sweepBullets() {
        for (const b of this.bullets.getChildren().slice()) {
          if (!b.active) continue;
          const bx = b.body.center.x, by = b.body.center.y, x0 = b.px, y0 = b.py;
          b.px = bx; b.py = by;
          if (x0 === undefined) continue;
          const tw = this.segHitSolid(x0, y0, bx, by, 2);
          if (tw === null) continue;
          let hitF = null, tf = 2;
          for (const f of [this.player, this.bot]) {
            if (f === b.owner || !f.alive) continue;
            const t = this.segHitBody(f, x0, y0, bx, by, 2);
            if (t !== null && t < tf) { tf = t; hitF = f; }
          }
          if (hitF && tf < tw) this.onHit(b, hitF);
          if (b.active) { this.impact(x0 + (bx - x0) * tw, y0 + (by - y0) * tw, 0xffee55); this.boom(b); b.destroy(); }
        }
      }
      // Which raised platform (if any) is this fighter standing on?
      standingOn(f) {
        const b = f.body; let best = null, bo = 0;
        for (const r of this.rects) {
          if (r.kind !== 'plat' || Math.abs(r.t - b.bottom) > 3) continue;
          const ov = Math.min(b.right, r.r) - Math.max(b.left, r.l);
          if (ov > bo) { bo = ov; best = r; }
        }
        return best;
      }
      // Ledge tip-off (replaces the old hard "ledge guard"). The old guard stopped fighters 9 units inside every platform edge,
      // nudged their x position directly, and ignored crates/bunkers/steps, so players could not walk off platforms but could still
      // balance on a few pixels of a crate corner. Now it is plain physics: once the centre of the body is past the edge of whatever it
      // stands on, it tips off and slides away (velocity only, never a position change). Walking in either direction is never blocked.
      // It runs on EVERY physics step, so a slow frame that runs several steps behaves the same as a fast one.
      standingAny(f) {
        const b = f.body; let best = null, bo = 0;
        for (const r of this.rects) {
          if (Math.abs(r.t - b.bottom) > 3 || r.r - r.l > 600) continue;
          const ov = Math.min(b.right, r.r) - Math.max(b.left, r.l);
          if (ov > bo) { bo = ov; best = r; }
        }
        return best;
      }
      stepGuard(f) {
        if (!f.alive) return;
        const b = f.body;
        if (!(b.blocked.down || b.touching.down)) return;
        const r = this.standingAny(f); if (!r) return;
        const cx = b.x + b.halfWidth;
        // Only tip off when the centre is past the edge of EVERY surface at this height. (Before, only the single best-overlap platform was
        // checked, so standing across two touching blocks/steps pushed the idle player sideways with no input.)
        for (const q of this.rects) if (Math.abs(q.t - b.bottom) <= 3 && cx >= q.l && cx <= q.r) return;
        // Narrow-gap rule: if the gap between this platform's edge and the next block is narrower than the body, the player cannot fall into it.
        // Pushing sideways there pinned the player on a few pixels of the corner (the "glitch + moves by itself" seen on the Nature map), so slide
        // back ONTO the platform instead. Decided from the map geometry (not from wall contact), so it can never flip-flop frame to frame.
        const gapL = (() => { let g = 1e9; for (const q of this.rects) if (q !== r && q.r <= r.l + 0.5 && q.t < b.bottom - 4 && q.b > b.top + 4) g = Math.min(g, r.l - q.r); return g; })();
        const gapR = (() => { let g = 1e9; for (const q of this.rects) if (q !== r && q.l >= r.r - 0.5 && q.t < b.bottom - 4 && q.b > b.top + 4) g = Math.min(g, q.l - r.r); return g; })();
        if (cx < r.l && b.acceleration.x <= 0) { const v = gapL < b.width ? 60 : -60; if (v < 0 ? b.velocity.x > v : b.velocity.x < v) b.velocity.x = v; }
        else if (cx > r.r && b.acceleration.x >= 0) { const v = gapR < b.width ? -60 : 60; if (v < 0 ? b.velocity.x > v : b.velocity.x < v) b.velocity.x = v; }
      }
      // Last resort: anyone who ends up outside the arena is put back on safe ground
      // Characters are solid: two living fighters never share the same space. The push is sideways only, so nobody can stand inside or balance on the other,
      // nobody is launched, and bullets still use the normal body boxes (nothing here makes anyone immune or blocks a shot). Online, each side only moves ITS OWN fighter
      // (half of the overlap each, because the opponent's screen does the same), so both screens settle on the same gap.
      separateBodies() {
        const a = this.player, b = this.bot; if (!a.alive || !b.alive || !a.body || !b.body) return;
        const ab = a.body, bb = b.body, ox = Math.min(ab.right, bb.right) - Math.max(ab.left, bb.left), oy = Math.min(ab.bottom, bb.bottom) - Math.max(ab.top, bb.top);
        if (ox <= 0 || oy <= 3) return;                                     // not touching (or only feet-on-head level: handled once the fall sinks 3px)
        const dir = ab.center.x === bb.center.x ? (a.x <= W / 2 ? -1 : 1) : (ab.center.x < bb.center.x ? -1 : 1);   // direction `a` is pushed (b gets the opposite)
        const blockedA = dir < 0 ? ab.blocked.left : ab.blocked.right, blockedB = dir < 0 ? bb.blocked.right : bb.blocked.left;
        let pa, pb;
        if (this.mp) { pa = blockedA ? 0 : (ox * 0.55) + 0.5; pb = 0; }       // online: only my own fighter moves
        else { pa = blockedA ? 0 : ox * (blockedB ? 1 : 0.5) + 0.25; pb = blockedB ? 0 : ox * (blockedA ? 1 : 0.5) + 0.25; }
        const mv = (f, d, v) => { d = Math.min(d, 7); if (!d) return; f.x += v * d; f.body.x += v * d; if (v * f.body.velocity.x < 0) f.body.velocity.x *= 0.3; };   // never faster than 7px a frame: smooth, no teleport
        mv(a, pa, dir); mv(b, pb, -dir);
      }
      recover(f) { if (f.y > 570 || f.y < -250 || f.x < -5 || f.x > W + 5) { f.setPosition(this.mapId !== 'neon' ? (f.x < W / 2 ? 80 : 880) : Phaser.Math.Clamp(f.x, 40, W - 40), this.spawnY).setVelocity(0, 0); f.rot = 0; } }
      // Is there floor under x within 'drop' units below the robot's feet? (so it never walks off a high platform edge; small steps such as crates are fine)
      supportAt(x, feet, drop) { if (x < 14 || x > W - 14) return false; return this.rects.some((r) => x >= r.l && x <= r.r && r.t >= feet - 8 && r.t <= feet + (drop || 14)); }
      // Height of any solid block directly in front of the robot's body (0 = clear)
      obstacleAhead(b, dir) {
        const feet = b.body.bottom, x1 = b.x + dir * 14, x2 = b.x + dir * 34, lo = Math.min(x1, x2), hi = Math.max(x1, x2);
        let h = 0;
        for (const r of this.rects) if (r.r > lo && r.l < hi && r.t < feet - 6 && r.b > b.body.top + 6) h = Math.max(h, feet - r.t);
        return h;
      }
      updateBot(time) {
        const b = this.bot, p = this.player;
        if (!b.alive) { b.setAccelerationX(0); return; }
        const ground = this.onGround(b), w = WEAPONS[b.wk], dx = p.x - b.x, adx = Math.abs(dx), toward = dx < 0 ? -1 : 1, feet = b.body.bottom;
        const D = diff(), X = AIX[S.difficulty] || AIX.normal;
        const los = p.alive && this.segHitSolid(b.x, b.y - 19, p.x, p.y - 19, 2) === null;   // a clear line to you: no wall, crate or platform in between
        if (los && !this.hadLos) this.seenAt = time; this.hadLos = los;
        const H = this.pHist || (this.pHist = []); H.push([time, p.x, p.y]); while (H.length > 2 && time - H[0][0] > 1500) H.shift();
        let tx = p.x, ty = p.y;
        if (D.react > 0) { const tt = time - D.react; let k = 0; while (k < H.length - 1 && H[k + 1][0] <= tt) k++; tx = H[k][1]; ty = H[k][2]; }          // aims where you were D.react ms ago
        if (D.lead > 0) { const tf = Math.hypot(tx - b.x, ty - b.y) / w.speed; tx += p.body.velocity.x * tf * D.lead; ty += p.body.velocity.y * tf * D.lead * 0.5; }   // aims ahead of your movement
        b.aim = Phaser.Math.Angle.Between(b.x, b.y - 19, tx, ty);
        if (this.state !== 'fight') { b.setVelocityX(0); return; }
        const jump = () => { b.setVelocityY(-P.jump); b.lastJump = time; };
        // Planned descent: if it has been up on a raised platform for a while and the player is far below, it may walk off on purpose
        const onPlat = ground && this.standingOn(b);
        if (!onPlat) this.platSince = 0; else if (!this.platSince) this.platSince = time;
        if (b.dropping && ground && (!onPlat || time > b.dropUntil)) b.dropping = false;
        if (onPlat && !b.dropping && !this.climb && time - this.platSince > 2200 && p.body.bottom - feet > 70) { b.dropping = true; b.dropUntil = time + 2500; }

        if (time > this.botNextMove) {                                  // think a few times per second
          this.botNextMove = time + Phaser.Math.Between(D.think[0], D.think[1]);
          const pref = w.pref * D.prefMul;
          this.botDir = adx > pref + 60 ? toward : adx < pref - 90 ? -toward : Phaser.Utils.Array.GetRandom(D.strafe ? [toward, -toward, -toward] : [0, 0, toward, -toward]);
          if (X.kite && b.hp < P.health * X.kite && adx < pref + 140) this.botDir = -toward;               // badly hurt: back off and keep range
          else if (!los && D.engage >= 1 && p.alive && Math.random() < 0.8) this.botDir = toward;           // no line to you: reposition instead of wasting shots
          if (D.engage < 1 && Math.random() > D.engage) this.botDir = Phaser.Utils.Array.GetRandom([0, 0, toward, -toward]);        // low levels often just dither
          this.climb = null;
          if (ground && feet - p.body.bottom > 70 && Math.random() < D.climb) {                    // player is higher up: find a platform to step onto
            let best = null, bd = 1e9;
            for (const r of this.rects) {
              const rise = feet - r.t;
              if (r.kind !== 'plat' || rise < 40 || rise > 130 || r.t < p.body.bottom - 20) continue;
              const d = Math.abs((r.l + r.r) / 2 - p.x) + Math.abs(r.t - p.body.bottom);
              if (d < bd) { bd = d; best = r; }
            }
            if (best) { const left = Math.abs(b.x - (best.l - 16)) < Math.abs(b.x - (best.r + 16)); this.climb = { r: best, ex: left ? best.l - 16 : best.r + 16, side: left ? 1 : -1 }; }
          }
          if (ground && !this.climb && Math.random() < D.hop && this.supportAt(b.x - 45, feet) && this.supportAt(b.x + 45, feet)) jump();   // occasional dodge hop, only where it is safe
        }

        let dir = this.botDir;
        if (this.climb) {
          const c = this.climb;
          if (ground) {
            if (feet <= c.r.t + 3) this.climb = null;                   // arrived on the platform
            else if (Math.abs(b.x - c.ex) < 8) { dir = c.side; jump(); }
            else dir = c.ex < b.x ? -1 : 1;
          } else dir = (c.r.l + c.r.r) / 2 < b.x ? -1 : 1;              // steer onto the platform while in the air
        }
        if (b.dropping) dir = toward;
        if (dir !== 0 && ground) {
          const oh = this.obstacleAhead(b, dir);
          if (oh > 0) { if (oh <= 62) jump(); else dir = 0; }           // hop over crates/bunker, stop at anything taller
          else if (!this.climb && !b.dropping && !this.supportAt(b.x + dir * 24, feet, 62)) { dir = 0; this.botDir = 0; this.botNextMove = time + 250; }   // platform edge ahead: stop
        }
        if ((dir < 0 && b.body.blocked.left) || (dir > 0 && b.body.blocked.right)) dir = 0;
        b.setVelocityX(dir * D.speed);
        if (D.dodge > 0 && ground && time > (b.dodgeAt || 0)) {          // jump away from a bullet that is about to hit (each bullet is judged once)
          for (const bl of this.bullets.getChildren()) {
            if (!bl.active || bl.owner !== p || bl.dodgeRoll) continue;
            const vx = bl.body.velocity.x, rel = b.x - bl.x;
            if (vx * rel > 0 && Math.abs(rel) < 330 && Math.abs(bl.y - (b.y - 6)) < 40) { bl.dodgeRoll = true; if (Math.random() < D.dodge) { jump(); b.dodgeAt = time + 700; break; } }
          }
        }

        if (b.burst && time - (b.lastShot || 0) > 900) b.burst = 0;                                   // the spray settles after a short pause
        if (p.alive && los && time - (this.seenAt || 0) >= X.sight && time >= this.botNextShot && adx < w.range * 1.1 && this.canFire(b, time)) {
          if (D.fire < 1 && Math.random() > D.fire) this.botNextShot = time + 350;                 // low levels sometimes hold fire
          else {
            const err = D.aimErr * (0.6 + 0.8 * Math.min(1, adx / w.range)) * (1 + X.mov * Math.min(1, Math.abs(p.body.velocity.x) / 200)) + X.spray * Math.min(6, b.burst || 0);   // farther, faster targets and long bursts are harder to hit
            b.aim += Phaser.Math.FloatBetween(-err, err); b.burst = (b.burst || 0) + 1; this.fire(b, time); this.botNextShot = time + w.interval * D.shotMul + Phaser.Math.Between(D.shotRand[0], D.shotRand[1]); }
        }
        if (!b.reloadUntil && b.ammo < w.mag * D.reloadAt && adx > w.range * (D.reloadAt > 0.3 ? 0.7 : 1)) this.reload(b, time);
      }
      drawHud() {
        const g = this.hud; g.clear();
        const bar = (x, y, w, hp, c, rtl) => {
          g.fillStyle(OUT, 1); g.fillRoundedRect(x - 3, y - 3, w + 6, 22, 8); g.fillStyle(0x2c3358, 1); g.fillRoundedRect(x, y, w, 16, 6);
          const fw = Math.max(0, w * hp / P.health);
          if (fw > 2) { g.fillStyle(c, 1); g.fillRoundedRect(rtl ? x + w - fw : x, y, fw, 16, 6); g.fillStyle(0xffffff, 0.45); g.fillRoundedRect((rtl ? x + w - fw : x) + 3, y + 2, Math.max(0, fw - 6), 4, 2); }
        };
        bar(66, 24, 244, this.player.hp, 0x27e8ff, false); bar(W - 310, 24, 244, this.bot.hp, 0xff8a1f, true);
        const set = (key, txt, val) => { if (this.cache[key] !== val) { this.cache[key] = val; txt.setText(val); } };
        set('ph', this.pHp, String(this.player.hp)); set('bh', this.bHp, String(this.bot.hp));
        const am = (f) => f.reloadUntil ? (f.wk === 'laser' ? 'RECHARGING' : 'RELOADING') : f.wk === 'laser' ? 'LASER GUN ' + Math.round(f.ammo * 100 / WEAPONS.laser.mag) + '%' : WEAPONS[f.wk].name.toUpperCase() + ' ' + f.ammo + '/' + WEAPONS[f.wk].mag;
        set('pa', this.pAmmo, am(this.player)); set('ba', this.bAmmo, am(this.bot));
        for (const [f, x, rtl] of [[this.player, 66, false], [this.bot, W - 66, true]]) {
          if (f.wk === 'laser' && !f.reloadUntil) {                              // battery: drains while the beam is on
            const bf = Math.max(0, Math.min(1, f.ammo / WEAPONS.laser.mag));
            g.fillStyle(OUT, 1); g.fillRect(rtl ? x - 104 : x - 2, 69, 106, 8); g.fillStyle(bf > 0.34 ? 0x7dff9b : 0xff4a4a, 1); g.fillRect(rtl ? x - 102 + 100 * (1 - bf) : x, 71, 100 * bf, 4);
            continue;
          }
          if (!f.reloadUntil) continue;
          const pr = Math.max(0, Math.min(1, 1 - (f.reloadUntil - this.time.now) / WEAPONS[f.wk].reload));
          g.fillStyle(OUT, 1); g.fillRect(rtl ? x - 104 : x - 2, 69, 106, 8); g.fillStyle(0xffe38a, 1); g.fillRect(rtl ? x - 102 + 100 * (1 - pr) : x, 71, 100 * pr, 4);
          g.lineStyle(3, 0xffe38a, 1); g.beginPath(); g.arc(f.x, f.y - 40, 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pr); g.strokePath();
        }
      }
    }

    game = new Phaser.Game({
      type: Phaser.AUTO, parent: 'game', backgroundColor: '#0b0b1e', width: 960, height: 540,
      physics: { default: 'arcade', arcade: { gravity: { y: P.gravity }, debug: false } },
      scale: { mode: Phaser.Scale.NONE },
      scene: [BootScene, LobbyScene, ArenaScene]
    });
    BR.game = game; BR.audio = AUD; window.BULLETRIFT = BR; BR.matchmaking = Matchmaking; BR.weaponSelect = WeaponSelect;
    BR.go = (name) => {
      XPS.hide();                                  // PLAY AGAIN / MENU: the Match Reward panel goes away at once
      paused = false; AUD.paused = false; AUD.run(false); $('pause').hidden = true; WeaponSelect.close(); BR.selecting = false;
      if (name === 'Lobby') { SER.active = false; plRelease(); if (BR.mpLive) { try { BR.mpLive.close(true); } catch (e) { /* ignore */ } BR.mpLive = null; BR.mpMap = null; BR.mpOpponent = null; } }   // leaving to the menu abandons any unfinished series
      ['Lobby', 'Arena'].forEach((k) => game.scene.stop(k));
      game.scene.start(name);
    };
  }

  // Keep the canvas sharp (device pixel ratio, capped at 2) and sized to the stage, never stretched.
  function sizeGame() {
    if (!game || !game.canvas) return;
    const r = $('game').getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.round(r.width)), h = Math.max(2, Math.round(r.height));
    game.canvas.style.width = w + 'px'; game.canvas.style.height = h + 'px';
    game.scale.resize(Math.round(w * d), Math.round(h * d)); game.scale.refresh();
  }
  const onResize = () => {
    sizeGame();
    if (isTouch && document.body.classList.contains('ingame') && window.matchMedia('(orientation: portrait)').matches && !paused && !BR.over && !BR.selecting) setPause(true);
  };
  if (isTouch) setInterval(() => { if (document.body.classList.contains('ingame') && window.matchMedia('(orientation: portrait)').matches && !paused && !BR.over && !BR.selecting) setPause(true); }, 500);
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
  if (window.ResizeObserver) new ResizeObserver(sizeGame).observe($('game'));
})();
