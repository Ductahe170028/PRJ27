// The white flash of a hit, for a Canvas renderer that cannot tint a picture white (`setTintFill` is WebGL only): a white copy of a frame's
// SHAPE (its opaque pixels turned white), made once per frame of picture the first time it is needed and shown over the sprite for
// 80 ms. There is a limit to how many are kept (the oldest is dropped), and all of them go when the level ends.
import type Phaser from 'phaser';

export const MAX_SILHOUETTES = 96;
export const silhouetteKey = (textureKey: string, frameName: string) => `white:${textureKey}:${frameName}`;

export class SilhouetteCache {
  private readonly keys: string[] = [];

  constructor(private readonly textures: Phaser.Textures.TextureManager, private readonly max = MAX_SILHOUETTES) {}

  get size(): number { return this.keys.length; }

  /** The texture key of the white shape of `frameName` of `textureKey`; made now when it does not exist yet. Undefined when it cannot be made. */
  get(textureKey: string, frameName: string): string | undefined {
    const key = silhouetteKey(textureKey, frameName);
    if (this.textures.exists(key)) return key;
    const frame = this.textures.getFrame(textureKey, frameName);
    const image = frame?.source.image as CanvasImageSource | undefined;
    if (!frame || !image) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = frame.cutWidth;
    canvas.height = frame.cutHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(image, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, frame.cutWidth, frame.cutHeight);
    ctx.globalCompositeOperation = 'source-in'; // keep the white only where the picture is opaque
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    while (this.keys.length >= this.max) {
      const oldest = this.keys.shift();
      if (oldest !== undefined) this.textures.remove(oldest);
    }
    const texture = this.textures.addCanvas(key, canvas);
    if (!texture) return undefined;
    this.keys.push(key);
    return key;
  }

  /** Forgets every silhouette (the level ended): their textures are removed. */
  clear(): void {
    for (const key of this.keys) if (this.textures.exists(key)) this.textures.remove(key);
    this.keys.length = 0;
  }
}
