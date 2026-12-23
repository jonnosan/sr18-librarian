/**
 * The page's one "untested" tag. Each tag names its claim in src/tested.ts and disappears once that claim is marked
 * tested there. Prose that only makes sense while a claim is untested goes in `IfUntested`, so nothing dangles when
 * the tag goes.
 */
import type { ComponentChildren } from "preact";
import { claim as claimOf, isTested, type ClaimId } from "../tested";

/** The tag's markup itself, for a legend that explains it (it names no claim). */
export function UntestedTag(props: { title?: string }) {
  return (
    <span class="tag" title={props.title ?? "Not yet tried on a real unit through this page"}>
      untested
    </span>
  );
}

/** The tag for one claim: nothing once the claim is tested. */
export function Untested(props: { claim: ClaimId }) {
  if (isTested(props.claim)) return null;
  const what = claimOf(props.claim)?.what;
  return <UntestedTag title={what ? `Not yet tried on a unit: ${what}` : undefined} />;
}

/** Its children only while the claim is untested (a sentence that says so, with its tag). */
export function IfUntested(props: { claim: ClaimId; children: ComponentChildren }) {
  return isTested(props.claim) ? null : <>{props.children}</>;
}
