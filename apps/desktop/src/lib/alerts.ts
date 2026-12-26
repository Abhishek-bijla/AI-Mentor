/** What each alert from the server means and what to do. */
export const ALERTS: Record<string, string> = {
  backup_failed: "The last automatic backup didn't work. Open Settings and choose Back up now.",
  disk_low: "This computer is almost out of disk space. Backups and new books may fail.",
};
