// デモを変換しながら手元で配信する．
import { context } from "esbuild";

const PORT = Number(process.env.PORT) || 5180;

const builder = await context({
  entryPoints: ["demo/main.ts"],
  outdir: "demo",
  bundle: true,
  format: "esm",
  sourcemap: "inline",
  write: false,
});
try {
  const { port } = await builder.serve({ servedir: "demo", host: "127.0.0.1", port: PORT });
  console.log(`デモ: http://127.0.0.1:${port}/`);
} catch (error) {
  console.error(`ポート${PORT}で配信を始められません．使用中でないか確認してください．`, error);
  await builder.dispose();
  process.exit(1);
}
