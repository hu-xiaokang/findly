import type {
  AiLocationDraft,
  ResolvedAiLocationPath
} from '../../types/ai-location';
import {
  clearAiLocationDraft,
  getAiLocationDraft,
  saveAiLocationDraft
} from '../../services/ai-location-draft';
import {
  refreshAiLocationDraft,
  updateAiLocationDraftPath
} from '../../services/ai-location-resolver';
import { commitAiLocationDraft } from '../../services/ai-location-commit';
import { getDatabase } from '../../services/database';
import { buildLocationPath } from '../../utils/location';

function decorate(draft: AiLocationDraft): any[] {
  const database = getDatabase();
  return draft.paths.map((path) => {
    let statusText = '';
    let statusType = path.resolution.status;
    if (
      path.resolution.status === 'matched' &&
      path.resolution.matchedLocationId
    ) {
      statusText = `已存在：${buildLocationPath(
        path.resolution.matchedLocationId,
        database.locations
      )}`;
    } else if (path.resolution.status === 'proposed_new') {
      const prefix = path.resolution.existingParentId
        ? buildLocationPath(
            path.resolution.existingParentId,
            database.locations
          )
        : '';
      statusText = `将创建：${[
        prefix,
        ...path.resolution.proposedSegments
      ]
        .filter(Boolean)
        .join(' → ')}`;
    } else {
      statusText = '需要修改为更明确的位置路径';
      statusType = 'ambiguous';
    }
    return {
      ...path,
      pathText: path.segments.join(' → '),
      dirty: false,
      statusText,
      statusType
    };
  });
}

Page({
  data: {
    draft: null as AiLocationDraft | null,
    paths: [] as any[],
    modelWarnings: [] as string[],
    canCommit: false,
    issueCount: 0,
    committing: false
  },

  onLoad() {
    try {
      const draft = getAiLocationDraft();
      if (!draft) {
        wx.showToast({ title: '没有待确认的位置草稿', icon: 'none' });
        setTimeout(() => wx.navigateBack(), 300);
        return;
      }
      const refreshed = refreshAiLocationDraft(draft);
      saveAiLocationDraft(refreshed);
      this.render(refreshed);
    } catch (error: any) {
      wx.showModal({
        title: '草稿不可用',
        content: error.message || '请重新生成',
        showCancel: false,
        success: () => wx.navigateBack()
      });
    }
  },

  render(draft: AiLocationDraft) {
    const issueCount = draft.paths.reduce(
      (count, path) => count + path.issues.length,
      0
    );
    this.setData({
      draft,
      paths: decorate(draft),
      modelWarnings: draft.modelWarnings,
      issueCount,
      canCommit: draft.paths.length > 0 && issueCount === 0
    });
  },

  onPathInput(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({
      [`paths[${index}].pathText`]: event.detail.value,
      [`paths[${index}].dirty`]: true,
      canCommit: false
    });
  },

  applyPath(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const viewPath = (this.data.paths as any[])[index];
    const draft = this.data.draft as AiLocationDraft;
    if (!viewPath || !draft.paths[index]) return;
    const segments = String(viewPath.pathText || '')
      .split(/\s*(?:→|>|\/|\n)\s*/)
      .map((item) => item.trim())
      .filter(Boolean);
    const paths: ResolvedAiLocationPath[] = JSON.parse(
      JSON.stringify(draft.paths)
    );
    paths[index] = updateAiLocationDraftPath(paths[index], segments);
    const next = { ...draft, paths };
    saveAiLocationDraft(next);
    this.render(next);
  },

  removePath(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const draft = this.data.draft as AiLocationDraft;
    const paths = [...draft.paths];
    paths.splice(index, 1);
    const next = { ...draft, paths };
    saveAiLocationDraft(next);
    this.render(next);
  },

  cancelDraft() {
    clearAiLocationDraft();
    wx.navigateBack();
  },

  commit() {
    if (!this.data.canCommit || this.data.committing) return;
    let draft = this.data.draft as AiLocationDraft;
    const database = getDatabase();
    if (database.revision !== draft.baseDatabaseRevision) {
      draft = refreshAiLocationDraft(draft, database);
      saveAiLocationDraft(draft);
      this.render(draft);
      wx.showModal({
        title: '位置数据已经变化',
        content: '系统已根据最新位置重新匹配，请再次检查。',
        showCancel: false
      });
      return;
    }
    this.setData({ committing: true });
    try {
      const result = commitAiLocationDraft(draft);
      wx.showModal({
        title: '位置结构已更新',
        content: `创建 ${result.createdLocationCount} 个位置，跳过 ${result.skippedExistingCount} 条已有路径。`,
        showCancel: false,
        success: () => wx.switchTab({ url: '/pages/locations/index' })
      });
    } catch (error: any) {
      wx.showModal({
        title: '无法创建位置',
        content: error.message || '写入失败，原有位置没有被修改',
        showCancel: false
      });
    }
    this.setData({ committing: false });
  }
});
