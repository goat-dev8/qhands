import { JudgesStatic } from './JudgesStatic';
import { RevokePanel } from './RevokePanel';

/** Judge-facing additions: the static copy plus the recorded revoke panel (read from the API). */
export function JudgesFunnel() {
  return <><JudgesStatic /><RevokePanel compact /></>;
}
