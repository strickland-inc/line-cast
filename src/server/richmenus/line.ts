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

export class RichMenuLine {
  constructor(readonly client: LineClient) {}

  createRichMenu(menu: RichMenuObject) {
    return labelled('createRichMenu', () => this.client.createRichMenu(menu));
  }

  uploadImage(richMenuId: string, image: Uint8Array, contentType: string) {
    const type = contentType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    return labelled('uploadRichMenuImage', () => this.client.uploadRichMenuImage(richMenuId, image, type));
  }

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

  async clearDefault(): Promise<void> {
    await labelled('clearDefaultRichMenu', async () => {
      try {
        await this.client.cancelDefaultRichMenu();
      } catch (err) {
        if (!isLineNotFound(err)) throw err;
      }
    });
  }

  currentDefault() {
    return labelled('getCurrentDefaultRichMenu', () => this.client.getDefaultRichMenuId());
  }

  linkBulk(richMenuId: string, userIds: string[]) {
    return labelled('linkRichMenuBulk', () => this.client.linkRichMenuToUsers(userIds, richMenuId));
  }
}

export async function richMenuLineForAccount(accountId: string): Promise<RichMenuLine | null> {
  const account = await getLineAccount(accountId);
  return account ? new RichMenuLine(clientForAccount(account)) : null;
}
