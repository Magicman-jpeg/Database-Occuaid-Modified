# Background music

The **Music: On/Off** button (sign-in card and sidebar, next to Sound and Theme) plays a quiet ambient loop.
By default the loop is generated in the browser by `docs/audio.js` with Web Audio, so no audio file ships with
the site.

## Use your own track

1. Save it as `docs/assets/audio/bgm.mp3` (this folder). MP3 plays in every current browser.
2. Reload the page and turn **Music: On**.

When music is first switched on, `audio.js` sends one `HEAD` request for `assets/audio/bgm.mp3`. If the file is
there, it loops that file instead of the generated music. If the file is missing (one 404 in the network log),
cannot be decoded, or the server answers with an HTML page, the generated loop plays instead.

The file goes through the same controls as the generated loop:

- Off by default; the choice is stored in `localStorage` under `occuaid_music`.
- Starts only after a click or key press, because browsers block autoplay.
- **Sound: Off** silences it, and it pauses while the tab is hidden.
- 1.5 s fade in and out, and a short dip under button sounds.
- Played at about -24 dB relative to the UI sounds (`MUSIC_LEVEL` in `docs/audio.js`). A mastered track is louder
  than the generated pads, so you may want to export it quieter, or lower `MUSIC_LEVEL`.

Use only audio you have the rights to publish. Keep it short (1 to 3 minutes) and loop-friendly, and aim for under
about 3 MB, because it downloads in full when music starts.
