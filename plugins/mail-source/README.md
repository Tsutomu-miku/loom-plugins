# Read-only mail context

Add an account in the Accounts tab. The default destination is IMAP over
verified TLS on port 993. Use an app password when the provider requires one.
An optional HTTP(S) CONNECT proxy can tunnel the TLS connection. A custom
mailbox or deep folder uses the provider's IMAP folder name.

The first sync reads the last 14 days and takes at most 100 messages. Later
runs use the stored UIDVALIDITY and last UID. Summary extraction skips
attachments and bounds the message transfer and stored text. Only the
configured folder is examined. The plugin does not change message flags.

Credentials in KV are authenticated-encrypted using the mode-0600
`imap-key.bin` in the plugin data directory. Keep this key with protected
backups of the plugin data. Passwords are never returned by the account API.

The latest 100 summaries per account remain available without Memory.
The plugin sends a redacted `mail.message.received` event for newly synced
messages. Notification forwarding requires an enabled rule with a category
or keyword. Clearing an account's archive preserves its sync cursor.
