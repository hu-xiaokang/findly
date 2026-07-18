import { initializeDatabase } from './services/database';
import { cleanupExpiredAiDraft } from './services/ai-draft';
import { cleanupExpiredAiLocationDraft } from './services/ai-location-draft';

App({
  globalData: {
    pendingBackup: null
  },

  onLaunch() {
    initializeDatabase();
    cleanupExpiredAiDraft();
    cleanupExpiredAiLocationDraft();
  }
});
