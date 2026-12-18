"""Reuse the upstream native broadcaster fixture without its reverse proxy or UI."""
from pathlib import Path
tests = Path('.build/base/crates/strims-wasm/tests')
original = (tests / 'ui_watch.rs').read_text()
start = original.index('    let bundle = match build(')
setup = original.index('    LocalSet::new()', start)
end = original.index('            let (origin, _front)', setup)
cleanup = original.index('            drop(publisher);', end)
code = original[:start] + original[setup:end] + '''
            // The test driver alone reads this loopback address.
            println!("READY {}", svc.addr(Service::Hls).unwrap());
            while !std::path::Path::new(&std::env::var("STOP_FILE").unwrap()).exists() {
                tokio::time::sleep(Duration::from_millis(200)).await;
                assert!(publisher.running());
            }
''' + original[cleanup:]
code = code.replace('wss://127.0.0.1:', 'wss://source.example.com:')
code = code.replace('let secs = PUBLISH_SECS.to_string();', 'let secs = "600".to_string();')
(tests / 'viewer_fixture.rs').write_text(code)
