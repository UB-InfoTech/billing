const fsPromises = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { pathToFileURL } = require("node:url");
const { safeHeader } = require("./quotationEmail");

const execFileAsync = promisify(execFile);

function quotationPdfError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

const MAX_QUOTATION_EMAIL_PDF_BYTES = 12 * 1024 * 1024;

function quotationPdfBrowserCandidates() {
  const candidates = [
    process.env.QUOTATION_PDF_BROWSER_PATH,
    process.env.CHROME_BIN
  ];
  if (process.platform === "win32") {
    for (const base of [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]) {
      if (!base) continue;
      candidates.push(
        path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(base, "Google", "Chrome", "Application", "chrome.exe")
      );
    }
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
    );
  }
  candidates.push(
    "chromium",
    "chromium-browser",
    "google-chrome",
    "google-chrome-stable",
    "chrome",
    "microsoft-edge",
    "msedge"
  );
  return [...new Set(candidates.filter(value => typeof value === "string" && value.trim()))];
}

async function resolveQuotationPdfBrowser() {
  for (const executable of quotationPdfBrowserCandidates()) {
    try {
      await execFileAsync(executable, ["--version"], {
        timeout: 10000,
        windowsHide: true,
        maxBuffer: 1024 * 1024
      });
      return executable;
    } catch {
      // Continue through standard install locations and PATH commands.
    }
  }
  throw quotationPdfError(
    503,
    "Quotation PDF attachments require Chromium, Google Chrome or Microsoft Edge on the server. Install a supported browser or set QUOTATION_PDF_BROWSER_PATH to its executable."
  );
}

async function renderQuotationPdfBuffer(html) {
  if (typeof html !== "string" || !/<html[\s>]/i.test(html)) {
    throw new Error("The saved quotation design did not produce printable HTML.");
  }
  const executable = await resolveQuotationPdfBrowser();
  const temporaryDirectory = await fsPromises.mkdtemp(path.join(os.tmpdir(), "billing-quotation-pdf-"));
  const htmlPath = path.join(temporaryDirectory, "quotation.html");
  const pdfPath = path.join(temporaryDirectory, "quotation.pdf");
  const profilePath = path.join(temporaryDirectory, "browser-profile");

  try {
    await fsPromises.writeFile(htmlPath, html, { encoding: "utf8", mode: 0o600, flag: "wx" });
    const args = [
      "--headless=new",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--disable-background-networking",
      "--no-first-run",
      "--no-default-browser-check",
      "--no-pdf-header-footer",
      "--hide-scrollbars",
      "--run-all-compositor-stages-before-draw",
      "--virtual-time-budget=10000",
      "--disable-features=Translate",
      "--user-data-dir=" + profilePath,
      "--print-to-pdf=" + pdfPath,
      pathToFileURL(htmlPath).href
    ];
    if (process.env.QUOTATION_PDF_NO_SANDBOX === "true") {
      args.unshift("--no-sandbox");
    }
    await execFileAsync(executable, args, {
      timeout: 60000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024
    });
    const buffer = await fsPromises.readFile(pdfPath);
    if (!Buffer.isBuffer(buffer) || buffer.length < 512 || buffer.subarray(0, 5).toString() !== "%PDF-") {
      throw new Error("The browser did not produce a valid quotation PDF.");
    }
    if (buffer.length > MAX_QUOTATION_EMAIL_PDF_BYTES) {
      throw quotationPdfError(413, "This quotation PDF is too large to attach. Use the secure customer link to share it instead.");
    }
    return buffer;
  } catch (error) {
    if (error.status) throw error;
    console.error("Quotation PDF browser rendering failed:", {
      browser: executable,
      error: error?.message || "Unknown rendering error"
    });
    throw quotationPdfError(
      503,
      "Unable to prepare the quotation PDF. Check the server's browser installation, sandbox support, QUOTATION_PDF_BROWSER_PATH and QUOTATION_PDF_NO_SANDBOX settings."
    );
  } finally {
    await fsPromises.rm(temporaryDirectory, { recursive: true, force: true }).catch(cleanupError => {
      console.error("Quotation PDF temporary files could not be removed:", cleanupError?.message || "Unknown cleanup error");
    });
  }
}

function quotationAttachmentFilename(quote) {
  const safeNumber = safeHeader(quote.quoteNumber || "Quotation", 80)
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "") || "Quotation";
  return safeNumber + ".pdf";
}


module.exports = { renderQuotationPdfBuffer, quotationAttachmentFilename };
