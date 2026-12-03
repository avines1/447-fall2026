import { BoxClient, BoxCcgAuth, BoxDeveloperTokenAuth, CcgConfig } from "box-node-sdk";
import { Readable } from "node:stream";

export interface BoxStorageConfig {
  /** Short-lived token for local testing. If set, the CCG fields are ignored. */
  developerToken?: string;
  clientId?: string;
  clientSecret?: string;
  /** Use enterpriseId for a service account, or userId to act as a user. */
  enterpriseId?: string;
  userId?: string;
  /** Default Box folder to upload into. "0" is the root folder. */
  defaultFolderId?: string;
}

export interface UploadResult {
  id: string;
  name: string;
  size?: number;
  sha1?: string;
  folderId: string;
}

export class BoxStorageService {
  private readonly client: BoxClient;
  private readonly defaultFolderId: string;

  constructor(config: BoxStorageConfig) {
    let auth: BoxDeveloperTokenAuth | BoxCcgAuth;

    if (config.developerToken) {
      auth = new BoxDeveloperTokenAuth({ token: config.developerToken });
    } else {
      if (!config.clientId || !config.clientSecret) {
        throw new Error("BoxStorageService requires clientId and clientSecret");
      }
      if (!config.enterpriseId && !config.userId) {
        throw new Error("BoxStorageService requires enterpriseId or userId");
      }
      auth = new BoxCcgAuth({
        config: new CcgConfig({
          clientId: config.clientId,
          clientSecret: config.clientSecret,
          ...(config.enterpriseId
            ? { enterpriseId: config.enterpriseId }
            : { userId: config.userId }),
        }),
      });
    }

    this.client = new BoxClient({ auth });
    this.defaultFolderId = config.defaultFolderId ?? "0";
  }

  /** Convenience factory reading from env vars (works with process.env or Hono's c.env). */
  static fromEnv(env: Record<string, string | undefined>): BoxStorageService {
    return new BoxStorageService({
      developerToken: env.BOX_DEVELOPER_TOKEN,
      clientId: env.BOX_CLIENT_ID,
      clientSecret: env.BOX_CLIENT_SECRET,
      enterpriseId: env.BOX_ENTERPRISE_ID,
      userId: env.BOX_USER_ID,
      defaultFolderId: env.BOX_FOLDER_ID,
    });
  }

  /** Upload a web-standard File (e.g. from Hono's parseBody / formData). */
  async uploadFile(file: File, folderId: string = this.defaultFolderId): Promise<UploadResult> {
    const buffer = Buffer.from(await file.arrayBuffer());
    return this.uploadBuffer(buffer, file.name, folderId);
  }

  /** Upload raw bytes. */
  async uploadBuffer(
    data: Buffer,
    fileName: string,
    folderId: string = this.defaultFolderId,
  ): Promise<UploadResult> {
    let uploaded;
    try {
      uploaded = await this.client.uploads.uploadFile({
        attributes: { name: fileName, parent: { id: folderId } },
        file: Readable.from(data),
      });
    } catch (err) {
      const status = (err as any)?.responseInfo?.statusCode;
      throw new Error(
        status === 409
          ? `A file named "${fileName}" already exists in folder ${folderId}`
          : `Box upload failed${status ? ` (HTTP ${status})` : ""}`,
        { cause: err },
      );
    }

    const entry = uploaded.entries?.[0];
    if (!entry) {
      throw new Error("Box returned no file entry after upload");
    }

    return {
      id: entry.id,
      name: entry.name ?? fileName,
      size: entry.size,
      sha1: entry.sha1,
      folderId,
    };
  }

  /** Download a file's bytes. */
  async downloadBuffer(fileId: string): Promise<Buffer> {
    let stream;
    try {
      stream = await this.client.downloads.downloadFile(fileId);
    } catch (err) {
      const status = (err as any)?.responseInfo?.statusCode;
      throw new Error(
        status === 404
          ? `Box file ${fileId} does not exist`
          : `Box download failed${status ? ` (HTTP ${status})` : ""}`,
        { cause: err },
      );
    }
    if (!stream) {
      throw new Error(`Box returned no content for file ${fileId}`);
    }

    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }
}