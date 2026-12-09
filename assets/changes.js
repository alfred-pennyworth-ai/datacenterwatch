import { load } from "./dates.js";
const history = await load("changes");
const tracking = document.getElementById("tracking"),
  list = document.getElementById("changes-list");
if (!history)
  tracking.textContent =
    "Change history unavailable. A baseline will appear after the first successful refresh.";
else {
  tracking.textContent = `Tracking since ${history.tracking_since}. First snapshots are baselines, not newly built facilities.`;
  for (const entry of history.entries) {
    const article = document.createElement("article"),
      heading = document.createElement("h2"),
      ul = document.createElement("ul");
    heading.textContent = new Date(entry.date).toLocaleDateString(undefined, {
      timeZone: "UTC",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    ul.className = "feed-row";
    for (const change of entry.changes) {
      const li = document.createElement("li");
      li.textContent = `${change.source} · ${change.kind}: ${change.name}${change.field ? ` — ${change.field}: ${change.before ?? "unavailable"} → ${change.after ?? "unavailable"}` : ""}`;
      ul.append(li);
    }
    article.append(heading, ul);
    list.append(article);
  }
}
