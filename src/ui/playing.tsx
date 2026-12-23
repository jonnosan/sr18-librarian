/** The refusal of a sound-ROM read while the unit plays (src/write/panel.ts `UnitPlaying`), with the way to STOP. */
import { PLAYING } from "../write/panel";

const [BEFORE, AFTER] = PLAYING.split("the Panel") as [string, string];

/** "✗ Not read. The unit is playing. Press STOP (on the unit or in the Panel), then try again." */
export function PlayingNote(props: { what: string; goRemote?: () => void; retry?: () => void }) {
  return (
    <p class="bad playing">
      ✗ {props.what}. {BEFORE}
      {props.goRemote ? (
        <button class="link" onClick={props.goRemote}>
          the Panel
        </button>
      ) : (
        "the Panel"
      )}
      {AFTER}, then{" "}
      {props.retry ? (
        <button class="link" onClick={props.retry}>
          try again
        </button>
      ) : (
        "try again"
      )}
      .
    </p>
  );
}
