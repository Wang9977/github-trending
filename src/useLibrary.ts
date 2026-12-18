import { useEffect, useState } from "react";
import { LIBRARY_KEY, emptyLibrary, parseLibrary } from "../shared/library";
import type { ReaderLibrary } from "../shared/library";

export function useLibrary() {
  const [state, setState] = useState(() => {
    try {
      const saved = localStorage.getItem(LIBRARY_KEY);
      return { data: saved ? parseLibrary(saved) : emptyLibrary(), error: "", damaged: false };
    } catch (error) {
      console.error("reader_storage_read_failed", error);
      return { data: emptyLibrary(), error: "本机数据读取失败，原有内容未覆盖。请检查浏览器存储权限，或导入有效备份恢复。", damaged: true };
    }
  });
  useEffect(() => {
    const listener = (event: StorageEvent) => {
      if (event.key !== LIBRARY_KEY) return;
      try {
        setState({ data: event.newValue ? parseLibrary(event.newValue) : emptyLibrary(), error: "", damaged: false });
      } catch (error) {
        console.error("reader_storage_sync_failed", error);
        setState((old) => ({ ...old, error: "其他标签页的数据无效，本页未覆盖它。", damaged: true }));
      }
    };
    window.addEventListener("storage", listener);
    return () => window.removeEventListener("storage", listener);
  }, []);

  function save(data: ReaderLibrary, recovering = false): boolean {
    if (state.damaged && !recovering) {
      setState((old) => ({ ...old, error: "原有本机数据异常，为防止覆盖，请先导入有效备份恢复。" }));
      return false;
    }
    try {
      const checked = parseLibrary(JSON.stringify(data));
      localStorage.setItem(LIBRARY_KEY, JSON.stringify(checked));
      setState({ data: checked, error: "", damaged: false });
      return true;
    } catch (error) {
      console.error("reader_storage_write_failed", error);
      setState((old) => ({ ...old, error: error instanceof Error ? `保存失败：${error.message}` : "本机保存失败，请检查存储空间和权限。" }));
      return false;
    }
  }
  return { library: state.data, error: state.error, save };
}
