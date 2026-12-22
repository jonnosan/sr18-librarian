/** The refusal of a sound-ROM read while the unit plays (src/write/panel.ts `UnitPlaying`), with the way to STOP. */
import { PLAYING } from "../write/panel";

const [BEFORE, AFTER] = PLAYING.split("Remote panel") as [string, string];

export function PlayingNote(props: { what: string; goRemote?: () => void }) {
  return (
    <p class="bad playing">
      ✗ {props.what}: {BEFORE}
      {props.goRemote ? (
        <button class="link" onClick={props.goRemote}>
          Remote panel
        </button>
      ) : (
        "Remote panel"
      )}
      {AFTER}. A playing unit moves the flash bank under the read, so what came back would be the wrong bytes.
    </p>
  );
}
