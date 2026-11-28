// リッチメニューで使う LINE の呼び出し。LineClient の例外を、line-harness-oss と同じ文言
// （`LINE createRichMenu failed: <status> <本文>`）に揃えて投げ直す。応答の error にそのまま出るため。
import { LineApiError, clientForAccount, getLineAccount, type LineClient, type RichMenuObject } from '../line';

export function isLineNotFound(err: unknown): boolean {
  return err instanceof LineApiError && err.status === 404;
}

async function labelled<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof LineApiError) throw new Error(`LINE ${label} failed: ${err.status} ${err.responseBody}`);
    throw err;
  }
}

/** リッチメニューグループの公開・解除・一括適用で使う操作 */
export class RichMenuLine {
  constructor(readonly client: LineClient) {}

  createRichMenu(menu: RichMenuObject) {
    return labelled('createRichMenu', () => this.client.createRichMenu(menu));
  }

  uploadImage(richMenuId: string, image: Uint8Array, contentType: string) {
    const type = contentType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    return labelled('uploadRichMenuImage', () => this.client.uploadRichMenuImage(richMenuId, image, type));
  }

  /** 404（もう無い）は成功として扱う */
  async deleteAlias(aliasId: string): Promise<void> {
    await labelled('deleteRichMenuAlias', async () => {
      try {
        await this.client.deleteRichMenuAlias(aliasId);
      } catch (err) {
        if (!isLineNotFound(err)) throw err;
      }
    });
  }

  createAlias(aliasId: string, richMenuId: string) {
    return labelled('createRichMenuAlias', () => this.client.createRichMenuAlias(aliasId, richMenuId));
  }

  /** 404（もう無い）は成功として扱う */
  async deleteRichMenu(richMenuId: string): Promise<void> {
    await labelled('deleteRichMenu', async () => {
      try {
        await this.client.deleteRichMenu(richMenuId);
      } catch (err) {
        if (!isLineNotFound(err)) throw err;
      }
    });
  }

  setDefault(richMenuId: string) {
    return labelled('setDefaultRichMenu', () => this.client.setDefaultRichMenu(richMenuId));
  }

  /** 全体の既定を外す。未設定でも成功 */
  async clearDefault(): Promise<void> {
    await labelled('clearDefaultRichMenu', async () => {
      try {
        await this.client.cancelDefaultRichMenu();
      } catch (err) {
        if (!isLineNotFound(err)) throw err;
      }
    });
  }

  /** 全体の既定の ID。未設定なら null */
  currentDefault() {
    return labelled('getCurrentDefaultRichMenu', () => this.client.getDefaultRichMenuId());
  }

  linkBulk(richMenuId: string, userIds: string[]) {
    return labelled('linkRichMenuBulk', () => this.client.linkRichMenuToUsers(userIds, richMenuId));
  }
}

/**
 * line_accounts の行からクライアントを作る。env の既定トークンには落とさない。
 * 行が無ければ null。
 */
export async function richMenuLineForAccount(accountId: string): Promise<RichMenuLine | null> {
  const account = await getLineAccount(accountId);
  return account ? new RichMenuLine(clientForAccount(account)) : null;
}
