export const $ = (id) => document.getElementById(id);
export function add(parent, tag, text, click) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (click) node.onclick = () => run(click);
  parent.append(node);
  return node;
}
let busy = false;
export async function run(fn) {
  if (busy) return;
  busy = true;
  $("notice").textContent = "확인 중…";
  try {
    await fn();
    if ($("notice").textContent === "확인 중…") $("notice").textContent = "";
  } catch (e) {
    $("notice").textContent = e.message || "네트워크를 확인하세요.";
  } finally {
    busy = false;
  }
}
export async function api(data, auth) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = "Bearer " + (await auth.getIdToken());
  const res = await fetch("/api/archive-sign", {
    method: "POST",
    headers,
    body: JSON.stringify(data),
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw Error("전자서명 서비스 연결을 확인하세요.");
  const r = await res.json();
  if (!res.ok || r.error)
    throw Error(r.error || "권한 또는 문서 상태를 확인하세요.");
  return r;
}
export function download(name, data) {
  const pdf = name.endsWith(".pdf");
  const blob = new Blob(
    [
      pdf
        ? Uint8Array.from(atob(data.pdf), (c) => c.charCodeAt(0))
        : JSON.stringify(data),
    ],
    { type: pdf ? "application/pdf" : "application/json" },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
