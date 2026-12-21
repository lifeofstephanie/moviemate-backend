# Persistent data

The PostgreSQL schema is defined in `models/schema.sql` and initialized on API startup. Application timestamps use Unix milliseconds. Movie and TV identifiers come from TMDB.

| Table | Identity | Stored data |
| --- | --- | --- |
| users | uid, a server-generated UUID | Case-insensitive unique email and salted password hash for password accounts, or unique provider/user identity for social accounts. Also holds display name, creation time, recovery-code digest, profile image and preferences. |
| sessions | SHA-256 digest of a random session token | Owning user and expiry. Logout removes one token. Password reset removes every session for that account. |
| watchlist | uid, media_type, id | Category, addition time and a JSON snapshot containing title, poster path, rating, overview, date and genre IDs. Updating the category moves that same entry. |
| oauth_requests | Digest of a random state value | Provider, code verifier and expiry. A callback consumes its request. |

The `data_migrations` table records completed one-time data imports. Watchlist snapshots and preferences use PostgreSQL JSONB.

Preferences store the active country and a mapping from country codes to selected TMDB provider IDs. A null value means the account has yet to choose preferences. Profile images are optional raster data URLs. The recommendations controller computes rankings from watchlist rows and current TMDB catalog data.
