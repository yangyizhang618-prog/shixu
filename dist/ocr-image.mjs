const asset = name => new URL('./vendor/ocr/' + name, import.meta.url).href;
let scriptLoad;

function loadEngine() {
  if (!scriptLoad) {
    scriptLoad = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = asset('tesseract.min.js');
      script.onload = () => resolve(globalThis.Tesseract);
      script.onerror = () => {
        script.remove();
        scriptLoad = null;
        reject(new Error('无法加载截图识别组件，请重试。'));
      };
      document.head.append(script);
    });
  }
  return scriptLoad;
}

// 识别结果里常见的噪音：汉字之间被插入空格、时间里的冒号两侧被断开、
// 气泡截图造成的成片空行、纯符号的分隔行。整理前先清一遍。
export function cleanupOcrText(text) {
  const lines = String(text).split(/\r\n?|\n/).map(line => line
    .replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '')
    .replace(/(\d)\s*[:：]\s*(\d)/g, '$1:$2')
    .replace(/[ \t]+$/g, ''));
  // 只保留有文字的行；OCR 的空行几乎都是版式间隙，不是用户输入的段落。
  return lines.filter(line => /[\p{L}\p{N}]/u.test(line)).join('\n').trim();
}

// 深色界面的截图常带透明通道存成 PNG，浅色文字垫在白底上会直接消失。
// 先按白底合成，几乎没有墨迹就换黑底再合成一次。
function inkFraction(context) {
  const {width, height} = context.canvas;
  const data = context.getImageData(0, 0, width, height).data;
  const stride = 4 * Math.max(1, Math.floor(data.length / 800000));
  let ink = 0;
  let samples = 0;
  for (let i = 0; i < data.length; i += stride) {
    if ((data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000 < 128) ink++;
    samples++;
  }
  return samples ? ink / samples : 0;
}

async function prepareImage(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('无法打开此图片，请试试 PNG、JPEG 或 WebP 截图。'); }
  try {
    const {width, height} = bitmap;
    const scale = Math.min(4200 / Math.max(width, height), Math.sqrt(8500000 / (width * height)), Math.max(1, Math.min(3, 1350 / width)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('此浏览器无法处理截图。');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (inkFraction(context) < 0.002) {
      const dark = document.createElement('canvas');
      dark.width = canvas.width;
      dark.height = canvas.height;
      const darkContext = dark.getContext('2d');
      darkContext.fillStyle = '#000';
      darkContext.fillRect(0, 0, dark.width, dark.height);
      darkContext.drawImage(bitmap, 0, 0, dark.width, dark.height);
      if (inkFraction(darkContext) > 0.002) return dark;
    }
    return canvas;
  } finally { bitmap.close(); }
}

// 第一轮把握不足时用的增强视图：再放大一档并拉对比度。
function enhancedView(canvas) {
  const boost = Math.min(1.4, 5600 / Math.max(canvas.width, canvas.height),
    Math.sqrt(12000000 / (canvas.width * canvas.height)), 1);
  const view = document.createElement('canvas');
  view.width = Math.max(1, Math.round(canvas.width * boost));
  view.height = Math.max(1, Math.round(canvas.height * boost));
  const context = view.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, view.width, view.height);
  context.filter = boost > 1.05 ? 'grayscale(1) contrast(1.6)' : 'grayscale(1) contrast(1.8)';
  context.drawImage(canvas, 0, 0, view.width, view.height);
  context.filter = 'none';
  return view;
}

// 词级结果收集（第 33 轮课程表识别）：tesseract v7 需要显式请求 blocks 才有词级
// 数据，且不同版本可能给 data.words 或 blocks→paragraphs→lines→words 层级——
// 两种形状都兼容，输出统一的 {text, confidence, x0, y0, x1, y1} 平面词表。
function collectWords(data) {
  const words = [];
  const push = list => {
    for (const word of list || []) {
      if (typeof word?.text !== 'string' || !word.text.trim() || !word.bbox) continue;
      words.push({text: word.text, confidence: Number.isFinite(word.confidence) ? word.confidence : 60,
        x0: word.bbox.x0, y0: word.bbox.y0, x1: word.bbox.x1, y1: word.bbox.y1});
    }
  };
  if (Array.isArray(data?.words) && data.words.length) push(data.words);
  else for (const block of data?.blocks || []) for (const paragraph of block?.paragraphs || []) for (const line of paragraph?.lines || []) push(line?.words);
  return words;
}

// 识别主流程（文本 + 词级坐标）。课程表网格重建需要词的包围盒；普通截图整理
// 只用文本。输出配置（blocks）只影响结果装配，不影响识别本身与文本质量。
export async function recognizeScreenshotDetailed(file, onProgress) {
  const canvas = await prepareImage(file);
  const engine = await loadEngine();
  let worker;
  let timer;
  let stopped = false;
  let rejectRecognition;
  const failed = new Promise((_, reject) => { rejectRecognition = reject; });
  try {
    timer = setTimeout(() => rejectRecognition(new Error('截图识别超时，请裁剪到待办列表后重试。')), 90000);
    const initialized = engine.createWorker(['chi_sim', 'eng'], engine.OEM.LSTM_ONLY, {
      workerPath: asset('worker.min.js'),
      workerBlobURL: false,
      corePath: asset('core/tesseract-core-lstm.wasm.js'),
      langPath: asset('lang'),
      logger: progress => {
        if (!stopped && progress.status === 'recognizing text') onProgress(progress.progress);
      },
      errorHandler: rejectRecognition
    }).then(result => {
      if (stopped) void result.terminate();
      return result;
    });
    worker = await Promise.race([initialized, failed]);
    const read = target => worker.setParameters({tessedit_pageseg_mode: engine.PSM.AUTO})
      .then(() => worker.recognize(target, {}, {blocks: true, text: true}));
    let result = await Promise.race([read(canvas), failed]);
    const confidence = value => (typeof value?.data?.confidence === 'number' ? value.data.confidence : null);
    // 平均把握明显偏低时，用增强视图再读一轮，取更可信的结果。
    if (confidence(result) !== null && confidence(result) < 60) {
      const retry = await Promise.race([read(enhancedView(canvas)), failed]);
      if ((confidence(retry) ?? -1) > confidence(result)) result = retry;
    }
    if (!result.data.text.trim()) return {text: '', words: []};
    if (confidence(result) !== null && confidence(result) < 55) {
      throw new Error('截图里的文字太淡或太模糊，识别把握不足，请换一张更清晰的截图。');
    }
    return {text: cleanupOcrText(result.data.text), words: collectWords(result.data)};
  } finally {
    stopped = true;
    clearTimeout(timer);
    canvas.width = 0;
    canvas.height = 0;
    if (worker) await worker.terminate();
  }
}

export async function recognizeScreenshot(file, onProgress) {
  const {text} = await recognizeScreenshotDetailed(file, onProgress);
  return text;
}
