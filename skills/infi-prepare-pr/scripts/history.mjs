// How HEAD stands against the branch it pushes to, for check.mjs's push advice: a force-push only
// for a rewrite of this checkout's own pushed commits, never over commits someone else pushed (a
// teammate, a bot that commits to the branch).

/**
 * @param {(args: string[]) => string} git runs git and returns its output; throws on failure
 * @param {string} ref the pushed branch (default `@{push}`)
 * @returns {"none" | "same" | "ahead" | "behind" | "rewrote" | "diverged"}
 *   - none: nothing to compare with (the branch was never pushed);
 *   - ahead: HEAD has new commits on top, a plain push works;
 *   - behind: the remote has commits this checkout lacks, and nothing new here;
 *   - rewrote: HEAD replaced commits this checkout pushed (an amend or a rebase; the pushed
 *     commit is in the HEAD reflog), so only a force-push updates the branch;
 *   - diverged: the remote has commits this checkout never had, and HEAD has its own: pull
 *     them in, then push.
 */
export function pushState(git, ref = "@{push}") {
  let pushed;
  try {
    pushed = git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  } catch {
    return "none";
  }
  if (!pushed) return "none";
  const head = git(["rev-parse", "HEAD"]);
  if (pushed === head) return "same";
  const isAncestor = (a, b) => {
    try {
      git(["merge-base", "--is-ancestor", a, b]);
      return true;
    } catch {
      return false;
    }
  };
  if (isAncestor(pushed, head)) return "ahead";
  if (isAncestor(head, pushed)) return "behind";
  let reflog = [];
  try {
    reflog = git(["reflog", "--format=%H", "-n", "200", "HEAD"]).split("\n");
  } catch {}
  return reflog.includes(pushed) ? "rewrote" : "diverged";
}
