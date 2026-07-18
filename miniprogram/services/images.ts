const IMAGE_DIRECTORY = `${wx.env.USER_DATA_PATH}/findly-images`;

function ensureDirectory(): void {
  const fs = wx.getFileSystemManager();
  try {
    fs.accessSync(IMAGE_DIRECTORY);
  } catch (_error) {
    fs.mkdirSync(IMAGE_DIRECTORY, true);
  }
}

export function chooseImage(): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success(result: any) {
        const file = result.tempFiles && result.tempFiles[0];
        if (!file || !file.tempFilePath) {
          reject(new Error('未选择照片'));
          return;
        }
        resolve(file.tempFilePath);
      },
      fail(error: any) {
        reject(error);
      }
    });
  });
}

function compressImage(path: string): Promise<string> {
  return new Promise((resolve) => {
    wx.getImageInfo({
      src: path,
      complete(info: any) {
        const dimensionOptions: Record<string, number> = {};
        if (info && info.width > 1280 && info.width >= info.height) {
          dimensionOptions.compressedWidth = 1280;
        } else if (info && info.height > 1280) {
          dimensionOptions.compressedHeight = 1280;
        }
        wx.compressImage({
          src: path,
          quality: 70,
          ...dimensionOptions,
          success(result: any) {
            resolve(result.tempFilePath || path);
          },
          fail() {
            resolve(path);
          }
        });
      }
    });
  });
}

export async function persistImage(
  tempPath: string,
  entityId: string
): Promise<string> {
  if (!tempPath) return '';
  if (tempPath.startsWith(IMAGE_DIRECTORY)) return tempPath;
  ensureDirectory();
  const compressed = await compressImage(tempPath);
  const extensionMatch = compressed.match(/\.([a-zA-Z0-9]+)(?:\?|$)/);
  const extension = extensionMatch ? extensionMatch[1].toLowerCase() : 'jpg';
  const filePath = `${IMAGE_DIRECTORY}/${entityId}_${Date.now()}.${extension}`;

  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().saveFile({
      tempFilePath: compressed,
      filePath,
      success() {
        resolve(filePath);
      },
      fail(error: any) {
        reject(new Error(error.errMsg || '照片保存失败'));
      }
    });
  });
}

export function removeImage(path: string): void {
  if (!path || !path.startsWith(IMAGE_DIRECTORY)) return;
  try {
    wx.getFileSystemManager().unlinkSync(path);
  } catch (_error) {
    // 文件可能已被系统清理，业务数据删除仍应继续。
  }
}

export function removeImages(paths: string[]): void {
  Array.from(new Set(paths.filter(Boolean))).forEach(removeImage);
}
