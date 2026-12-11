// Bonus round tuning: every number the playtest may want to change lives here.
// LEVELS_PER_CHAPTER is fixed by the design (10 levels per chapter); INFINITE_SEC is 5 s after playtest.
export const BONUS = {
  LEVELS_PER_CHAPTER: 10,
  INFINITE_SEC: 5,              // Lightning fruit: free slicing for this long (pauses with the game)
  STARTER_KNIVES: 3,            // given when the chapter's knife stock is 0
  COIN_PER_FRUIT: 1,            // each normal fruit pays once, on its first cut
  COMBO: [                      // normal fruits hit by ONE swipe -> extra coins (highest matching row wins)
    { min: 5, coins: 4 },
    { min: 3, coins: 2 },
  ],
  BOMB_PENALTY: 3,              // coins lost per bomb hit (never below 0); the swipe's combo is cancelled
  CRYSTAL_BARS: 5,              // Crystal fruit: hits before it shatters
  CRYSTAL_COIN: 1,              // coins per Crystal hit (at most one bar per swipe)

  // ---- the blade (classic free-drawn slicing) ----
  BLADE_MIN_SPEED: 5,           // world units/s the finger must move for the blade to cut (the screen is ~6.5 wide)
  BLADE_SLOW_END: 0.12,         // s slower than that and the stroke is over: speeding up again starts a new stroke
  BLADE_MIN_LEN: 0.6,           // a stroke shorter than this that hits nothing is a flick: no knife spent

  // ---- waves ----
  FRUIT_WIDTH: 0.95,            // world units across one fruit
  FRUITS: ['Apple', 'Orange', 'Peach', 'Lemon', 'Mandarin', 'Tomato', 'Kiwi', 'Pomegranete', 'Mango', 'Avocado'],
  LAUNCH_Y: -5.6,               // fruits fly up from below the grinder
  APEX: [3.2, 5.6],             // apex height range (y) of a launch; the HUD starts at ~7.7
  WAVE_GAP: 0.55,               // s between the field clearing and the next wave
  WAVE_GAP_INFINITE: 0.25,      // faster waves while the Lightning booster runs
  WAVE_TIMEOUT: 3.4,            // s before the next wave comes anyway
  CRYSTAL_EVERY: 5,             // a Crystal joins wave 3, then every N waves (one at a time)
  LIGHTNING_EVERY: 6,           // a Lightning fruit joins wave 4, then every N waves (not while one runs)
  BOMB_FROM_WAVE: 2,            // wave 1 has no bomb: an easy combo to learn on
  END_DELAY: 1.0,               // s after the last swipe's effects before the summary opens
};

/** combo coins for n normal fruits hit by one swipe */
export const comboCoins = n => (BONUS.COMBO.find(r => n >= r.min) || { coins: 0 }).coins;
