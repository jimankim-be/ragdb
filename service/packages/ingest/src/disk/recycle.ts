/**
 * 디스크 정리 — 휴지통으로 보내기. 이 프로그램에서 다른 프로그램을 띄워 원래 파일을 옮기는 곳은 이 파일 하나입니다.
 * (scripts/rules.test.ts 의 허용 목록이 "디스크 정리 가운데 child_process 를 쓰는 파일은 이것 하나, execFile 한 번"을 못 박습니다.)
 *
 * Node 에는 휴지통 함수가 없고 새 꾸러미는 더하지 않습니다. 그래서 윈도우의 powershell.exe 하나를 띄웁니다:
 *   - 실행 파일은 %SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe 의 절대 경로입니다(PATH 에서 찾지 않습니다)
 *   - execFile 로 띄웁니다(셸 없음). 인자는 상수 글뿐입니다: -NoLogo -NoProfile -NonInteractive -Sta -EncodedCommand <상수 스크립트>
 *   - 경로 · 크기는 표준 입력의 JSON 한 줄로만 갑니다. 사용자 입력이 명령 글에 섞일 길이 없습니다
 *   - 작업 폴더는 System32, 환경 변수는 가려 뽑은 여덟 + PATH(System32 쪽 셋)뿐입니다
 *   - 한 줄씩 주고받습니다: 항목 하나를 보내면 스크립트가 그 하나를 하고 답 한 줄을 쓴 뒤 다음 줄을 기다립니다.
 *     Node 가 죽으면 표준 입력이 닫혀 스크립트가 스스로 끝납니다
 *
 * 스크립트는 휴지통으로 갈 수 없는 것을 미리 거르고(드라이브 종류 · 휴지통 설정 · 크기 · 자리 · 이름 · 길이 · 볼륨),
 * 윈도우가 "휴지통으로 보낸다"고 알릴 때만 지우게 하며, 지운 뒤 원래 자리를 다시 봅니다. 확인할 수 없으면 지우지 않습니다.
 * 휴지통을 비우지 않고, 휴지통에 든 것을 읽지 않습니다.
 *
 * 시험 러너(VITEST) 안이거나 윈도우가 아니면 프로그램을 띄우지 않습니다 — open() 이 { ok: false, why: 'trash-unavailable' } 인 세션을 줍니다.
 * send 는 항목마다 울타리 안쪽인지(insideFence) 스스로 한 번 더 봅니다.
 */
import { execFile } from 'node:child_process'
import { join, parse } from 'node:path'
import { insideFence } from './cleanup-check.ts'

export interface RecycleBin {
  open(): Promise<RecycleSession>
}
export interface RecycleSession {
  /** 첫 인사의 답. ok 가 false 면 probe · send 는 늘 { r: 'trash-unavailable' } */
  readonly ok: boolean
  /** '' | 'restricted' | 'not-interactive' | 'script-error' | 'trash-unavailable' | 'timeout' */
  readonly why: string
  probe(item: RecycleItem): Promise<RecycleReply>
  send(item: RecycleItem, timeoutMs: number): Promise<RecycleReply>
  /** 표준 입력을 닫고 끝나기를 기다립니다. waitMs 안에 안 끝나면 끝냅니다(kill) */
  close(waitMs?: number): Promise<void>
}
/** bytes — 파일: 크기 / 폴더: 휴지통 확인용 온 크기(fullBytes). mtimeMs — 파일: Math.trunc 한 고친 날 / 폴더: null */
export type RecycleItem = { path: string; kind: 'file' | 'dir'; bytes: number; mtimeMs: number | null }
/** r 은 스크립트의 답 + Node 가 짓는 'timeout' · 'trash-unavailable' · 'outside-fence'. pre · post 는 윈도우가 알림을 부른 횟수 */
export type RecycleReply = { r: string; pre: number; post: number; detail?: string }

/** 시간 제한(ms): 첫 인사 · 미리 보기 한 줄 · 파일 보내기 · 폴더 보내기 */
export const RECYCLE_TIMEOUTS = { hello: 30_000, probe: 30_000, sendFile: 120_000, sendDir: 600_000 } as const

/** 상수 스크립트. 줄 끝은 \n 입니다. 값이 끼어들 자리가 없습니다(경로는 표준 입력으로만 받습니다) */
export const RECYCLE_SCRIPT = String.raw`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
function Say($o){[Console]::Out.WriteLine(($o|ConvertTo-Json -Compress -Depth 4));[Console]::Out.Flush()}
$hi=@{v=2;ok=$false;why='';detail=''}
try{
if($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage'){throw 'restricted'}
if(-not [Environment]::UserInteractive){throw 'not-interactive'}
Add-Type -TypeDefinition @'
using System;using System.Text;using System.Runtime.InteropServices;
namespace RagdbBin{
[ComImport,Guid("04b0f1a7-9490-44bc-96e1-4296a31252e2"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ISink{
[PreserveSig]int StartOperations();
[PreserveSig]int FinishOperations(int hr);
[PreserveSig]int PreRenameItem(uint f,IntPtr i,IntPtr n);
[PreserveSig]int PostRenameItem(uint f,IntPtr i,IntPtr n,int hr,IntPtr c);
[PreserveSig]int PreMoveItem(uint f,IntPtr i,IntPtr d,IntPtr n);
[PreserveSig]int PostMoveItem(uint f,IntPtr i,IntPtr d,IntPtr n,int hr,IntPtr c);
[PreserveSig]int PreCopyItem(uint f,IntPtr i,IntPtr d,IntPtr n);
[PreserveSig]int PostCopyItem(uint f,IntPtr i,IntPtr d,IntPtr n,int hr,IntPtr c);
[PreserveSig]int PreDeleteItem(uint f,IntPtr i);
[PreserveSig]int PostDeleteItem(uint f,IntPtr i,int hr,IntPtr c);
[PreserveSig]int PreNewItem(uint f,IntPtr d,IntPtr n);
[PreserveSig]int PostNewItem(uint f,IntPtr d,IntPtr n,IntPtr t,uint a,int hr,IntPtr c);
[PreserveSig]int UpdateProgress(uint t,uint s);
[PreserveSig]int ResetTimer();
[PreserveSig]int PauseTimer();
[PreserveSig]int ResumeTimer();}
[ComImport,Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IOp{
[PreserveSig]int Advise(ISink s,out uint c);
[PreserveSig]int Unadvise(uint c);
[PreserveSig]int SetOperationFlags(uint f);
[PreserveSig]int SetProgressMessage(IntPtr a);
[PreserveSig]int SetProgressDialog(IntPtr a);
[PreserveSig]int SetProperties(IntPtr a);
[PreserveSig]int SetOwnerWindow(IntPtr a);
[PreserveSig]int ApplyPropertiesToItem(IntPtr a);
[PreserveSig]int ApplyPropertiesToItems(IntPtr a);
[PreserveSig]int RenameItem(IntPtr a,IntPtr b,IntPtr c);
[PreserveSig]int RenameItems(IntPtr a,IntPtr b);
[PreserveSig]int MoveItem(IntPtr a,IntPtr b,IntPtr c,IntPtr d);
[PreserveSig]int MoveItems(IntPtr a,IntPtr b);
[PreserveSig]int CopyItem(IntPtr a,IntPtr b,IntPtr c,IntPtr d);
[PreserveSig]int CopyItems(IntPtr a,IntPtr b);
[PreserveSig]int DeleteItem(IntPtr item,IntPtr sink);
[PreserveSig]int DeleteItems(IntPtr a);
[PreserveSig]int NewItem(IntPtr a,uint b,IntPtr c,IntPtr d,IntPtr e);
[PreserveSig]int PerformOperations();
[PreserveSig]int GetAnyOperationsAborted(out int a);}
[ComImport,Guid("3ad05575-8857-4850-9277-11b85bdb8e09")]public class FileOp{}
public class Sink:ISink{
public int pre,post,hr;public bool can=true,inBin;
public int StartOperations(){return 0;}
public int FinishOperations(int h){return 0;}
public int PreRenameItem(uint f,IntPtr i,IntPtr n){return 0;}
public int PostRenameItem(uint f,IntPtr i,IntPtr n,int h,IntPtr c){return 0;}
public int PreMoveItem(uint f,IntPtr i,IntPtr d,IntPtr n){return 0;}
public int PostMoveItem(uint f,IntPtr i,IntPtr d,IntPtr n,int h,IntPtr c){return 0;}
public int PreCopyItem(uint f,IntPtr i,IntPtr d,IntPtr n){return 0;}
public int PostCopyItem(uint f,IntPtr i,IntPtr d,IntPtr n,int h,IntPtr c){return 0;}
public int PreDeleteItem(uint f,IntPtr i){pre++;if(pre>1||(f&0x80u)==0)can=false;return can?0:unchecked((int)0x80004004);}
public int PostDeleteItem(uint f,IntPtr i,int h,IntPtr c){post++;if(post==1){hr=h;inBin=c!=IntPtr.Zero;}return 0;}
public int PreNewItem(uint f,IntPtr d,IntPtr n){return 0;}
public int PostNewItem(uint f,IntPtr d,IntPtr n,IntPtr t,uint a,int h,IntPtr c){return 0;}
public int UpdateProgress(uint t,uint s){return 0;}
public int ResetTimer(){return 0;}
public int PauseTimer(){return 0;}
public int ResumeTimer(){return 0;}}
[StructLayout(LayoutKind.Sequential)]public struct RbInfo{public int cb;public long size;public long items;}
public static class Bin{
[DllImport("shell32.dll",CharSet=CharSet.Unicode)]static extern int SHCreateItemFromParsingName(string p,IntPtr bc,ref Guid iid,out IntPtr item);
[DllImport("shell32.dll",CharSet=CharSet.Unicode)]static extern int SHQueryRecycleBinW(string root,ref RbInfo info);
[DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool GetVolumeNameForVolumeMountPointW(string mount,StringBuilder name,uint len);
[DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool GetVolumePathNameW(string path,StringBuilder root,uint len);
public static int Pre,Post;
public static string Volume(string root){var sb=new StringBuilder(64);return GetVolumeNameForVolumeMountPointW(root,sb,64)?sb.ToString():null;}
public static string Mount(string path){var sb=new StringBuilder(300);return GetVolumePathNameW(path,sb,300)?sb.ToString():null;}
public static long Used(string root){if(IntPtr.Size!=8)return -1;var i=new RbInfo();i.cb=Marshal.SizeOf(typeof(RbInfo));return SHQueryRecycleBinW(root,ref i)==0?i.size:-1;}
public static string Send(string path){
Pre=0;Post=0;
var iid=new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");IntPtr item;
int hr=SHCreateItemFromParsingName(path,IntPtr.Zero,ref iid,out item);
if(hr<0)return "failed:"+hr.ToString("X8");
try{var op=(IOp)new FileOp();var sink=new Sink();uint cookie;
hr=op.SetOperationFlags(0x00180654u);if(hr<0)return "failed:"+hr.ToString("X8");
hr=op.Advise(sink,out cookie);if(hr<0)return "failed:"+hr.ToString("X8");
hr=op.DeleteItem(item,IntPtr.Zero);if(hr<0)return "failed:"+hr.ToString("X8");
hr=op.PerformOperations();op.Unadvise(cookie);
Pre=sink.pre;Post=sink.post;
if(!sink.can)return "not-recyclable";
if(sink.pre==1&&sink.post==1&&sink.hr>=0)return sink.inBin?"recycled":"gone-unverified";
return "failed:"+(sink.post>0?sink.hr:hr).ToString("X8");
}finally{Marshal.Release(item);}}}}
'@
$hi.ok=$true
}catch{$hi.why=if("$_" -match '^(restricted|not-interactive)$'){"$_"}else{'script-error'};$hi.detail=("$_" -replace '[^\x20-\x7e]','?')}
Say $hi
if(-not $hi.ok){exit 0}
$bb='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket'
$drives=@{}
function Drive($root){
$d=@{ok=$false;why='';maxBytes=0;usedBytes=0}
try{
if(([IO.DriveInfo]$root).DriveType -ne 'Fixed'){$d.why='drive-type';return $d}
$vol=[RagdbBin.Bin]::Volume($root)
$guid=if($vol -match '(\{[0-9a-fA-F-]+\})'){$Matches[1]}else{$null}
$pol=0
foreach($h in 'HKCU:','HKLM:'){$v=Get-ItemProperty -LiteralPath "$h\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" -Name NoRecycleFiles -ErrorAction SilentlyContinue;if($v -and $v.NoRecycleFiles -eq 1){$pol=1}}
$kf=0
foreach($s in @(Get-ChildItem -LiteralPath "$bb\KnownFolder" -ErrorAction SilentlyContinue)){$v=Get-ItemProperty -LiteralPath $s.PSPath -ErrorAction SilentlyContinue;if($null -eq $v -or $null -eq $v.NukeOnDelete -or $v.NukeOnDelete -ne 0){$kf=1}}
$key=if($guid){Get-ItemProperty -LiteralPath "$bb\Volume\$guid" -ErrorAction SilentlyContinue}else{$null}
$used=[RagdbBin.Bin]::Used($root)
if($pol -eq 1){$d.why='bin-off'}
elseif(-not $key -or $null -eq $key.MaxCapacity -or $null -eq $key.NukeOnDelete){$d.why='bin-unknown'}
elseif($key.NukeOnDelete -ne 0){$d.why='bin-off'}
elseif($kf -eq 1 -or $used -lt 0){$d.why='bin-unknown'}
else{$d.ok=$true;$d.maxBytes=[long]$key.MaxCapacity*1048576;$d.usedBytes=$used}
}catch{$d.why='bin-unknown'}
return $d}
function Look($it,$p){
$dir=$it.kind -eq 'dir'
$fi=if($dir){[IO.DirectoryInfo]$p}else{[IO.FileInfo]$p}
if(-not $fi.Exists){return 'missing'}
if(($fi.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){return 'changed'}
if($dir){return ''}
$ms=[long][Math]::Floor(($fi.LastWriteTimeUtc.Ticks-621355968000000000)/10000)
if($fi.Length -ne [long]$it.bytes -or $ms -ne [long]$it.mtimeMs){return 'changed'}
return ''}
function Gone($it,$p){if($it.kind -eq 'dir'){-not [IO.Directory]::Exists($p)}else{-not [IO.File]::Exists($p)}}
while($true){
$line=[Console]::In.ReadLine()
if($null -eq $line){break}
$r=@{v=2;r='';pre=0;post=0}
$stop=$false
try{
$it=$line|ConvertFrom-Json
$p=[string]$it.path
$size=[long]$it.bytes
if($it.v -ne 2 -or ($it.mode -ne 'probe' -and $it.mode -ne 'send') -or ($it.kind -ne 'file' -and $it.kind -ne 'dir') -or $size -lt 0){$r.r='bad-request'}
elseif($p -notmatch '^[A-Za-z]:\\[^\\]' -or $p -match '[\*\?"<>\|/\x00-\x1f]' -or $p.IndexOf(':',2) -ge 0 -or $p -match '\\\\' -or $p -match '[\. ](\\|$)' -or $p -match '\\(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.[^\\]*)?(\\|$)'){$r.r='bad-path'}
elseif($p.Length -gt 240){$r.r='too-long'}
else{
$root=$p.Substring(0,3);$k=$root.Substring(0,1).ToLower()
if($it.mode -eq 'send' -or -not $drives.ContainsKey($k)){$drives[$k]=Drive $root}
$d=$drives[$k]
$mount=[RagdbBin.Bin]::Mount($p)
if(-not $d.ok){$r.r=$d.why}
elseif($null -eq $mount -or $mount.ToLower() -ne $root.ToLower()){$r.r='mount'}
elseif($size -gt $d.maxBytes){$r.r='too-big'}
elseif($d.usedBytes+$size -gt $d.maxBytes){$r.r='bin-full'}
else{
$look=Look $it $p
if($look -ne ''){$r.r=$look}
elseif($it.mode -eq 'probe'){$r.r='ok';$d.usedBytes+=$size}
else{
$r.r=[RagdbBin.Bin]::Send($p);$r.pre=[RagdbBin.Bin]::Pre;$r.post=[RagdbBin.Bin]::Post
$gone=Gone $it $p
if($r.r -eq 'recycled'){if(-not $gone){$r.r='still-there'}}
elseif($gone){$r.r='gone-unverified';$stop=$true}
}}}
}catch{$r.r='script-error';$r.detail=("$_" -replace '[^\x20-\x7e]','?');$stop=$true}
Say $r
if($stop){break}
}
`

const ENCODED = Buffer.from(RECYCLE_SCRIPT, 'utf16le').toString('base64')
/** 상수 글 + ENCODED 뿐입니다 */
export const RECYCLE_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand', ENCODED] as const
const ENV_KEYS = ['SystemRoot', 'windir', 'SystemDrive', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA'] as const

/** ASCII 가 아닌 글자는 \uXXXX 로 적습니다(표준 입력의 글자 꼴에 기대지 않게) */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/** powershell.exe 의 절대 경로와 System32. SystemRoot 가 "드라이브 뿌리 바로 아래의 폴더 하나"가 아니면 null */
export function recycleProgram(systemRoot: string | undefined): { exe: string; sys32: string } | null {
  if (systemRoot === undefined || systemRoot === '') return null
  const parsed = parse(systemRoot)
  if (!/^[A-Za-z]:\\$/.test(parsed.root) || parsed.dir !== parsed.root || parsed.base === '') return null
  const sys32 = join(systemRoot, 'System32')
  return { exe: join(sys32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), sys32 }
}

const unavailable = (why: string): RecycleSession => {
  const reply = async (): Promise<RecycleReply> => ({ r: 'trash-unavailable', pre: 0, post: 0 })
  return { ok: false, why, probe: reply, send: reply, close: async () => undefined }
}

function replyOf(line: string): RecycleReply {
  try {
    const value = JSON.parse(line) as { v?: unknown; r?: unknown; pre?: unknown; post?: unknown; detail?: unknown }
    if (value.v !== 2 || typeof value.r !== 'string') return { r: 'script-error', pre: 0, post: 0, detail: 'bad-reply' }
    const detail = typeof value.detail === 'string' && value.detail !== '' ? { detail: value.detail.slice(0, 200) } : {}
    return { r: value.r, pre: Number(value.pre) || 0, post: Number(value.post) || 0, ...detail }
  } catch {
    return { r: 'script-error', pre: 0, post: 0, detail: 'bad-reply' }
  }
}

/** 진짜 휴지통. 시험에서는 쓰지 않습니다(testkit 의 가짜를 끼웁니다) */
export function createRecycleBin(): RecycleBin {
  return { open }
}

async function open(): Promise<RecycleSession> {
  // 시험 러너 안과 윈도우가 아닌 곳에서는 띄우지 않습니다.
  if (process.platform !== 'win32' || process.env.VITEST !== undefined) return unavailable('trash-unavailable')
  const program = recycleProgram(process.env.SystemRoot)
  if (program === null) return unavailable('trash-unavailable')
  const env: Record<string, string> = {}
  for (const key of ENV_KEYS) {
    const value = process.env[key]
    if (value !== undefined) env[key] = value
  }
  // PSModulePath 는 주지 않습니다.
  env.PATH = [program.sys32, join(program.sys32, 'Wbem'), join(program.sys32, 'WindowsPowerShell', 'v1.0')].join(';')

  let ended = false
  let buffer = ''
  const lines: string[] = []
  let waiter: ((line: string | null) => void) | null = null
  let exited: () => void = () => undefined
  const exitPromise = new Promise<void>((done) => (exited = done))
  const wake = (line: string | null): void => {
    const call = waiter
    waiter = null
    call?.(line)
  }
  let child: ReturnType<typeof execFile>
  try {
    // execFile 의 시간 제한은 쓰지 않습니다(줄마다 Node 가 잽니다).
    child = execFile(program.exe, [...RECYCLE_ARGS], { windowsHide: true, maxBuffer: 4_194_304, encoding: 'utf8', cwd: program.sys32, env }, () => {
      ended = true
      exited()
      wake(null)
    })
  } catch {
    return unavailable('trash-unavailable')
  }
  child.on('error', () => {
    ended = true
    exited()
    wake(null)
  })
  child.stdin?.on('error', () => undefined)
  child.stdout?.on('data', (chunk: string | Buffer) => {
    buffer += String(chunk)
    for (;;) {
      const at = buffer.indexOf('\n')
      if (at < 0) break
      const line = buffer.slice(0, at).replace(/\r$/, '').trim()
      buffer = buffer.slice(at + 1)
      if (line === '') continue
      if (waiter !== null) wake(line)
      else lines.push(line)
    }
  })
  /** 답 한 줄을 기다립니다. 시간이 넘으면 'timeout', 프로그램이 끝났으면 null */
  const nextLine = (timeoutMs: number): Promise<string | null | 'timeout'> => {
    const ready = lines.shift()
    if (ready !== undefined) return Promise.resolve(ready)
    if (ended) return Promise.resolve(null)
    return new Promise((done) => {
      const timer = setTimeout(() => {
        waiter = null
        done('timeout')
      }, timeoutMs)
      waiter = (line) => {
        clearTimeout(timer)
        done(line)
      }
    })
  }
  const kill = (): void => {
    if (ended) return
    try {
      child.kill()
    } catch {
      // 이미 끝났습니다.
    }
  }

  // 첫 인사
  let ok = false
  let why = 'script-error'
  const hello = await nextLine(RECYCLE_TIMEOUTS.hello)
  if (hello === 'timeout') {
    why = 'timeout'
    kill()
  } else if (hello === null) why = 'trash-unavailable'
  else {
    try {
      const value = JSON.parse(hello) as { v?: unknown; ok?: unknown; why?: unknown }
      ok = value.v === 2 && value.ok === true
      why = ok ? '' : typeof value.why === 'string' && value.why !== '' ? value.why : 'script-error'
    } catch {
      why = 'script-error'
    }
  }
  // 줄 하나씩만 주고받습니다(겹쳐 부르면 차례로 섭니다).
  let dead = !ok
  let queue: Promise<unknown> = Promise.resolve()
  const ask = (mode: 'probe' | 'send', item: RecycleItem, timeoutMs: number): Promise<RecycleReply> => {
    const run = async (): Promise<RecycleReply> => {
      if (dead || ended) return { r: 'trash-unavailable', pre: 0, post: 0 }
      try {
        child.stdin?.write(`${asciiJson({ v: 2, mode, path: item.path, kind: item.kind, bytes: item.bytes, mtimeMs: item.mtimeMs })}\n`)
      } catch {
        dead = true
        return { r: 'trash-unavailable', pre: 0, post: 0 }
      }
      const line = await nextLine(timeoutMs)
      if (line === 'timeout') {
        // 시간이 넘으면 끝내고 이 세션을 버립니다.
        dead = true
        kill()
        return { r: 'timeout', pre: 0, post: 0 }
      }
      if (line === null) {
        dead = true
        return { r: 'timeout', pre: 0, post: 0, detail: 'exited' }
      }
      const reply = replyOf(line)
      // 이 답들 뒤에는 스크립트가 스스로 끝납니다.
      if (reply.r === 'gone-unverified' || reply.r === 'script-error') dead = true
      return reply
    }
    const result = queue.then(run, run)
    queue = result.catch(() => undefined)
    return result
  }
  return {
    ok,
    why,
    probe: (item) => ask('probe', item, RECYCLE_TIMEOUTS.probe),
    send: async (item, timeoutMs) => {
      // 지우는 함수 자신이 울타리를 한 번 더 봅니다.
      if (!(await insideFence(item.path))) return { r: 'outside-fence', pre: 0, post: 0 }
      return ask('send', item, timeoutMs)
    },
    close: async (waitMs = 5_000) => {
      dead = true
      try {
        child.stdin?.end()
      } catch {
        // 이미 닫혔습니다.
      }
      if (ended) return
      if (waitMs <= 0) {
        kill()
        return
      }
      let timer: NodeJS.Timeout | undefined
      await Promise.race([exitPromise, new Promise<void>((done) => (timer = setTimeout(done, waitMs)))])
      clearTimeout(timer)
      kill()
    },
  }
}
