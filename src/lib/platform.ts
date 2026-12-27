const agent = navigator.userAgent;

export const WINDOWS = agent.includes("Windows");
export const LINUX = agent.includes("Linux") && !agent.includes("Android");

/** What the switch "Fast match details" does; the download key is only read on Windows. */
export const FAST_DETAILS_HINT = WINDOWS
  ? "Otherwise they often take hours. After a match, never during one, the app reads its download key from Deadlock's memory and sends it with the match ID to deadlock-api.com."
  : "Otherwise they often take hours. After a match, the app sends its match ID to deadlock-api.com.";
