//! Clang's WASI build can plan a link but cannot fork. Read its -### output
//! as data and execute only the two known, hash-checked WebAssembly modules.
use super::Result;

pub(super) fn needs_plan(args: &[String]) -> bool {
    matches!(args[0].as_str(), "clang" | "clang++")
        && !args[1..].iter().any(|a| {
            matches!(
                a.as_str(),
                "-c" | "-S"
                    | "-E"
                    | "-M"
                    | "-MM"
                    | "-fsyntax-only"
                    | "-cc1"
                    | "-cc1as"
                    | "-###"
                    | "--version"
                    | "-dumpmachine"
                    | "-dumpversion"
                    | "--help"
                    | "-help"
                    | "-fdriver-only"
                    | "--analyze"
            ) || a.starts_with("-print")
        })
}

fn words(mut line: &str) -> Result<Vec<String>> {
    let mut result = Vec::new();
    while !line.trim_start().is_empty() {
        let mut chars = line.trim_start().chars();
        if chars.next() != Some('"') {
            return Err("expected quoted Clang argument".into());
        }
        let mut value = String::new();
        loop {
            match chars.next().ok_or("incomplete Clang plan")? {
                '"' => break,
                '\\' => value.push(chars.next().ok_or("incomplete Clang escape")?),
                c => value.push(c),
            }
        }
        line = chars.as_str();
        result.push(value);
    }
    Ok(result)
}
pub(super) fn steps(stderr: &[u8]) -> Result<Vec<Vec<String>>> {
    let mut steps = Vec::new();
    for line in std::str::from_utf8(stderr)?
        .lines()
        .filter(|s| s.starts_with(" \""))
    {
        let mut args = words(line)?;
        match args.first().map(String::as_str) {
            Some(""|"clang"|"clang++") if matches!(args.get(1).map(String::as_str),Some("-cc1"|"-cc1as"))=>args[0]="clang".to_owned(),
            Some("wasm-ld")=>{},
            _=>return Err("Clang requested an unsupported subprogram. Use separate compile and wasm-ld commands.".into()),
        }
        if steps.len() >= 1024 {
            return Err("too many Clang steps".into());
        }
        steps.push(args);
    }
    Ok(steps)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quoted_paths_and_allowlist() {
        let s = steps(
            br#" "" "-cc1" "space and \"quote\""
 "wasm-ld" "a.o"
"#,
        )
        .unwrap();
        assert_eq!(s[0], ["clang", "-cc1", "space and \"quote\""]);
        assert!(steps(br#" "/bin/sh" "-c" "anything""#).is_err());
        assert!(steps(br#" "clang" "-o" "loop""#).is_err());
    }
}

pub(super) fn reads_stdin(args: &[String]) -> bool {
    let mut rest = args.iter().skip(1);
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "-o"
            | "--output"
            | "-MF"
            | "-MT"
            | "-MQ"
            | "-dependency-file"
            | "-serialize-diagnostic-file" => {
                rest.next();
            }
            "-" => return true,
            _ => {}
        }
    }
    false
}
pub(super) fn diagnostics(stderr: &[u8], verbose: bool) -> Result<Vec<u8>> {
    if verbose {
        return Ok(stderr.to_owned());
    }
    let mut out = String::new();
    for line in std::str::from_utf8(stderr)?.lines() {
        if !line.starts_with(" \"")
            && ["warning:", "error:", "note:"]
                .iter()
                .any(|m| line.contains(m))
        {
            out.push_str(line);
            out.push('\n');
        }
    }
    Ok(out.into_bytes())
}
#[test]
fn stdin_and_output_are_independent() {
    let args = |s: &str| s.split_whitespace().map(String::from).collect::<Vec<_>>();
    assert!(!reads_stdin(&args("clang -E foo.c -o -")));
    assert!(!reads_stdin(&args("wasm-opt foo.wasm --output -")));
    assert!(reads_stdin(&args("clang -x c - -o -")));
    assert_eq!(
        diagnostics(b"clang: warning: example\n \"wasm-ld\"\n", false).unwrap(),
        b"clang: warning: example\n"
    );
}
