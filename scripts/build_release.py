"""Build an allowlisted static artifact. Does not publish, upload or change data."""
import argparse
import hashlib
import json
import re
from pathlib import Path
import shutil
import sys
ROOT=Path(__file__).resolve().parents[1]
ASSETS=(
    'index.html','style.css','app.js','storage.js','indexeddb.js',
    'model/journal-runtime-index.mjs','model/journal-runtime.mjs','model/journal-index.mjs','model/journal-protocol.mjs','model/journal-idb.mjs','model/journal-database.mjs',
    'model/backup-size.mjs','model/backup-size-json.mjs',
    'model/draft-collector.mjs','model/backup-v6.mjs','model/backup-v5-preview.mjs','model/backup-v5.mjs','model/backup-v4.mjs','model/backup-v4-export.mjs','model/local-backup-v4.mjs',
    'model/reference-preimage.mjs','model/repeat-results.mjs','model/plan-overview.mjs','model/plan-import.mjs','model/drive-incremental-client.mjs','model/drive-incremental-worker.mjs','model/drive-incremental.mjs','model/drive-reminder.mjs','model/drive-status.mjs','model/drive-sync.mjs','model/google-drive.mjs','model/training-model.mjs','model/backup.mjs','model/backup-json.mjs',
    'model/restore-comparison.mjs','model/canonical-restore-gate.mjs','model/evidence-proof.mjs','model/canonical-rescue.mjs','model/canonical-restore.mjs','model/canonical-restore-worker.mjs',
    'model/canonical-backup.mjs','model/canonical-json-transport.mjs','model/canonical-json-parser.mjs','model/canonical-export.mjs','model/canonical-export-worker.mjs',
    'model/compact-backup-reader.mjs','model/compact-backup-writer.mjs','model/compact-backup-preview.mjs','model/compact-backup-restore.mjs',
    'model/legacy-backup.mjs','model/legacy-model.mjs','model/v2-plan-data.mjs','model/v2-plan.mjs','model/performance.mjs','model/performance-editor.mjs','model/workout-drafts.mjs','model/journal.mjs',
    'manifest.webmanifest','icon.svg','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png',
)
FILES=(*ASSETS,'sw.js','release.json')

def sha(data):return hashlib.sha256(data).hexdigest()

def generate(root=ROOT):
    root=Path(root).resolve()
    files={}
    for name in ASSETS:
        path=root/name
        if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root):
            raise ValueError('Missing or unsafe runtime asset: '+name)
        files[name]=path.read_bytes()
    template=(root/'scripts/service-worker.template.js').read_text()
    # Hash a neutral identity slot, then stamp the actual document and verify
    # those final bytes in the service worker cache.
    pattern=rb'(<meta name="pushpull-release" content=")(?:[a-f0-9]{24}|__RELEASE__)(">)'
    index,count=re.subn(pattern,rb'\g<1>__RELEASE__\g<2>',files['index.html'])
    if count!=1:raise ValueError('Expected one release identity in index.html')
    files['index.html']=index
    inputs=[{'path':name,'sha256':sha(body)} for name,body in files.items()]
    release=sha((template+json.dumps(inputs,sort_keys=True)).encode())[:24]
    files['index.html']=re.sub(pattern,lambda m:m[1]+release.encode()+m[2],index)
    precache=[{'path':name,'sha256':sha(body)} for name,body in files.items()]
    worker=template.replace('__RELEASE__',release).replace('__PRECACHE__',json.dumps(precache,indent=2))
    files['sw.js']=worker.encode()
    metadata={'format':'pushpull-static-release','version':1,'release':release,'files':{name:sha(body) for name,body in sorted(files.items())}}
    files['release.json']=(json.dumps(metadata,indent=2)+'\n').encode()
    return files

def build(output,root=ROOT):
    if Path(output).is_symlink():raise ValueError('Output must not be a symlink')
    output=Path(output).resolve()
    root=Path(root).resolve()
    if output==root or root.is_relative_to(output):raise ValueError('Output must not contain the checkout')
    files=generate(root)
    # Refuse to overwrite unknown files, including accidentally saved JSON backups.
    if output.exists():
        actual={str(p.relative_to(output)) for p in output.rglob('*') if p.is_file() or p.is_symlink()}
        if actual-set(FILES):raise ValueError('Output contains files outside the runtime allowlist')
        if any(p.is_symlink() for p in output.rglob('*')):raise ValueError('Symlink in output')
        if any((output/name).read_bytes()!=files[name] for name in actual):raise ValueError('Existing release is immutable; build into a new empty output directory')
    output.mkdir(parents=True,exist_ok=True)
    for name,body in files.items():
        path=output/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(body)
    return json.loads(files['release.json'])

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    group=parser.add_mutually_exclusive_group()
    group.add_argument('--refresh-worker',action='store_true')
    group.add_argument('--check',action='store_true')
    parser.add_argument('--output',type=Path,default=ROOT/'dist')
    args=parser.parse_args()
    generated=generate()
    if args.refresh_worker:
        for name in ('index.html','sw.js'):(ROOT/name).write_bytes(generated[name])
        print('Refreshed release identity and sw.js; no deployment performed')
    elif args.check:
        for name in ('index.html','sw.js'):
            if (ROOT/name).read_bytes()!=generated[name]:
                raise ValueError(f'Stale {name}: run python3 scripts/build_release.py --refresh-worker')
        print('Release identity, worker and runtime asset hashes match')
    else:
        result=build(args.output)
        print('Built static release '+result['release']+' in '+str(args.output)+'; no deployment performed')

if __name__=='__main__':
    try:main()
    except (ValueError,OSError) as error:print(str(error),file=sys.stderr);sys.exit(1)
