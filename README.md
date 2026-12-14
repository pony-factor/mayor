# Mayor

Mayor is a reusable GitHub Action for public governance rosters, group mentions, and advisory vote tallies on issues and pull requests. No server, dependencies, or personal access token are required.

## Install

Copy [the example workflow](examples/mayor.yml) to `.github/workflows/mayor.yml` in each participating repository's default branch. Pin the action to a reviewed full commit SHA for production use instead of the example's moving main ref. The workflow runs on newly created issue comments, including PR conversation comments. It does not check out or execute PR code.

Create `.github/mayor.json` on a **public** registry repository's default branch. By default, this is the caller repository. Set the action's `registry-repository` and `registry-path` inputs to use a different public registry. Protect registry and workflow changes with the governance process appropriate to your organization.

```json
{
  "groups": {
    "stewards": {
      "members": ["example-alice", "example-bob", "example-carol"],
      "requiredApprovals": 2
    }
  }
}
```

These are illustrative handles, not an actual steward roster. Replace them with authorized GitHub logins (without @). Group keys are lowercase, membership is case-insensitive, duplicates are rejected, and each group may have 1–50 members. The threshold defaults to the number of registered members if omitted.

## Commands

Post a standalone comment on an open issue or PR:

| Command | Purpose |
| --- | --- |
| `/mayor ping stewards` | Mention group members who have not participated or been mentioned by Mayor for that group. |
| `/mayor request stewards` | Invite outstanding participants and show the registered approval threshold. |
| `/mayor request stewards 3` | Same, with an explicit threshold for this tally. |
| `/mayor status stewards 3` | Show the roster and tally without notifying anyone. |
| `/mayor vote stewards approve` | Record an issue vote; use against or abstain for other choices. |

Only repository users with write, maintain, or admin permission can invoke notification or status commands. Registered members may cast issue votes without write access, provided they can comment. The latest explicit vote comment for each member counts; a later vote supersedes an earlier vote. Edited or deleted vote comments affect subsequent tallies. Ordinary comments and reactions are participation, not votes.

On PRs, Mayor counts native GitHub approvals by registered members for the current head commit only. The PR author cannot approve their own PR. A newer changes-requested or dismissed decision replaces an earlier approval; a comment-only review does not. If a threshold cannot be met by the eligible roster, Mayor reports that fact. Use native PR reviews rather than issue vote commands on PRs.

Mayor lists everyone in the roster (including people who already participated) without mentioning them again. Authors, conversation commenters, PR reviewers, inline review commenters, and reactions on the issue/PR itself are considered participation. Reactions on individual comments are not collected. Previous mentions by the GitHub Actions bot for the same group and thread are suppressed. A rerun for the same command comment ID does not post a duplicate. Deleting bot comments removes this history; the example workflow serializes commands per thread, but GitHub may replace pending runs under bursts. Reissue a command if a pending run is dropped.

The threshold is advisory, not a persistent policy override: repeat an explicit number for subsequent status checks, or change the registry default. The action does not grant repository permissions, request native GitHub reviewers, merge PRs, or enforce branch protection. An approved registry vote need not satisfy GitHub's separate branch protection rules.

## Development

Run `node --test` with Node 24. Tests use synthetic rosters and mock GitHub responses; no live notifications are sent.
