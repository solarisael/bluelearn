# Database

The [Rust migrations](../../api/migrations/) extend a Bluelearn PostgreSQL database. They assume existing Auth users, profiles, roles, account status, guides, revisions and requests. Use a local copy with synthetic data. Point GoTrue and Rust at the same database.

## What must survive a change

All names below are in the `api` schema unless qualified. Read the SQL for columns and constraints.

| Data | Rule |
| --- | --- |
| `sessions` | Store a token digest, not the cookie. Credential changes revoke sessions through a trigger on `auth.users`. |
| `boards`, `draft_details` | Check ownership. Details belong to a draft revision. Reject stale writes rather than replacing the newer copy. |
| `shelf_items` | A path has one resume point. A planet, an island on it and a guide there are three independent bookmarks. Preserve the selected explanation and catalogue. |
| `reading_preferences` | History starts off. A write from an older consent epoch must not repopulate cleared history. |
| `community_previews`, `community_guides`, `community_editions` | Check the preview before publishing. Removing the draft or author must not remove the edition. Verification applies to one edition. |
| `request_authors`, `request_answers`, `request_board` | Only the requester chooses an answer. It must belong to that request. |
| `reader_editions` | Check the local guide and revision. A shared slug does not establish identity. |

## Before changing stored data

Add a migration instead of editing one already applied. Start the [API](../../api/README.md) twice against an isolated copy. Check old and new records. Try a second account and a signed-out reader. Inspect stored rows as well as responses. Rehearse [rollback](deployment.md#rollback) before a hosted migration.
