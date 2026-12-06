//! Bundled offline inspirational quotes ported from `legacy/src/lib/quotes.ts`.

use chrono::{DateTime, Datelike, Timelike, Utc};
use chrono_tz::Tz;

/// A bundled study quote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Quote {
    pub text: &'static str,
    pub author: &'static str,
}

impl Quote {
    /// Formats the quote identically to legacy: `"<text>" — <author>`.
    pub fn formatted(&self) -> String {
        format!("\"{}\" — {}", self.text, self.author)
    }
}

/// The 12 fallback quotes retained for offline-first desktop operation.
pub const FALLBACK_QUOTES: [Quote; 12] = [
    Quote {
        text: "Discipline is the bridge between goals and accomplishment.",
        author: "Jim Rohn",
    },
    Quote {
        text: "We are what we repeatedly do. Excellence, then, is not an act, but a habit.",
        author: "Will Durant",
    },
    Quote {
        text: "You do not rise to the level of your goals. You fall to the level of your systems.",
        author: "James Clear",
    },
    Quote {
        text: "Amateurs sit and wait for inspiration, the rest of us just get up and go to work.",
        author: "Stephen King",
    },
    Quote {
        text: "The secret of getting ahead is getting started.",
        author: "Mark Twain",
    },
    Quote {
        text: "What gets measured gets managed.",
        author: "Peter Drucker",
    },
    Quote {
        text: "Focus is saying no to a thousand good ideas.",
        author: "Steve Jobs",
    },
    Quote {
        text: "Don't watch the clock; do what it does. Keep going.",
        author: "Sam Levenson",
    },
    Quote {
        text: "The successful warrior is the average man, with laser-like focus.",
        author: "Bruce Lee",
    },
    Quote {
        text: "If you spend too much time thinking about a thing, you'll never get it done.",
        author: "Bruce Lee",
    },
    Quote {
        text: "Doubt kills more dreams than failure ever will.",
        author: "Suzy Kassem",
    },
    Quote {
        text: "Small disciplines repeated with consistency every day lead to great achievements gained slowly over time.",
        author: "John C. Maxwell",
    },
];

/// Selects the quote for the current 12-hour slot in the user's configured timezone.
pub fn quote_for_instant(utc_now: DateTime<Utc>, tz: Tz) -> &'static Quote {
    let local = utc_now.with_timezone(&tz);
    let half_day_slot = (local.ordinal0() * 2 + u32::from(local.hour() >= 12)) as usize;
    &FALLBACK_QUOTES[half_day_slot % FALLBACK_QUOTES.len()]
}
