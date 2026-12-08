export type FileHandle = {
  kind: "file";
  getFile(): Promise<File>;
};

type FilePickerOptions = { types: { description: string; accept: Record<string, string[]> }[] };
type FilePickerWindow = Window & {
  showOpenFilePicker?: (options: FilePickerOptions) => Promise<FileHandle[]>;
};

export function supportsFileHandles(): boolean {
  return typeof (window as FilePickerWindow).showOpenFilePicker === "function";
}

export async function pickFile(options: FilePickerOptions): Promise<{ file: File; handle: FileHandle } | undefined> {
  const picker = window as FilePickerWindow;
  try {
    const [handle] = await picker.showOpenFilePicker!(options);
    return { file: await handle.getFile(), handle };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return undefined;
    } else {
      throw error;
    }
  }
}

export function pickJsonFile() {
  return pickFile({ types: [{ description: "JSON files", accept: { "application/json": [".json"] } }] });
}

export async function droppedFile(event: DragEvent): Promise<{ file: File; handle?: FileHandle } | undefined> {
  const item = event.dataTransfer?.items[0] as (DataTransferItem & {
    getAsFileSystemHandle?: () => Promise<FileHandle | { kind: string } | null>;
  }) | undefined;
  const fallbackFile = event.dataTransfer?.files[0];
  const handle = await item?.getAsFileSystemHandle?.();
  if (handle?.kind === "file") {
    const fileHandle = handle as FileHandle;
    return { file: await fileHandle.getFile(), handle: fileHandle };
  } else if (fallbackFile !== undefined) {
    return { file: fallbackFile };
  }
}

export function watchOpenedFile(
  handle: FileHandle,
  initialContents: string,
  onChange: (file: File, contents: string) => Promise<void>,
  onError: (error: unknown) => void,
): () => void {
  let contents = initialContents;
  let checking = false;
  const timer = window.setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      const file = await handle.getFile();
      const nextContents = await file.text();
      if (nextContents !== contents) {
        contents = nextContents;
        await onChange(file, nextContents);
      }
    } catch (error) {
      onError(error);
    } finally {
      checking = false;
    }
  }, 1000);
  return () => window.clearInterval(timer);
}

export type JsonFileHandle = FileHandle;
export const supportsJsonFileHandles = supportsFileHandles;
export const droppedJsonFile = droppedFile;
export const watchOpenedJson = watchOpenedFile;
