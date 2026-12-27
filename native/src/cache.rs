// This directory contains native code. Its location is controlled only by the
// host user. Neither the guest filesystem nor the project supplies its path.
use crate::Result;
use std::{
    env, fs, io,
    os::unix::fs::{DirBuilderExt, MetadataExt},
    path::{Path, PathBuf},
};
use wasmtime::{Cache, CacheConfig};

fn absolute(name: &str) -> Option<PathBuf> {
    env::var_os(name)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
}

fn location() -> Result<PathBuf> {
    if env::var_os("WASM_TOOLKIT_CACHE_DIR").is_some() {
        return absolute("WASM_TOOLKIT_CACHE_DIR")
            .ok_or("WASM_TOOLKIT_CACHE_DIR must be absolute".into());
    }
    let home = || absolute("HOME");
    #[cfg(target_os = "macos")]
    let base = home().map(|p| p.join("Library/Caches"));
    #[cfg(not(target_os = "macos"))]
    let base = absolute("XDG_CACHE_HOME").or_else(|| home().map(|p| p.join(".cache")));
    Ok(base
        .ok_or("missing user cache location")?
        .join("wasm-toolkit"))
}

fn private_dir(dir: &Path) -> Result<()> {
    match fs::DirBuilder::new().mode(0o700).create(dir) {
        Ok(()) => (),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
        Err(e) => return Err(e.into()),
    }
    let meta = fs::symlink_metadata(dir)?;
    if !meta.is_dir()
        || meta.uid() != rustix::process::geteuid().as_raw()
        || meta.mode() & 0o077 != 0
    {
        return Err(format!("expected a private, owned directory at {}", dir.display()).into());
    }
    Ok(())
}

pub fn open() -> Result<Cache> {
    let root = location()?;
    let parent = root.parent().ok_or("invalid cache location")?;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(parent)?;
    private_dir(&root)?;
    let jit = root.join("wasmtime");
    private_dir(&jit)?;
    let mut config = CacheConfig::new();
    config.with_directory(jit);
    Ok(Cache::new(config)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{PermissionsExt, symlink};
    #[test]
    fn rejects_shared_directories_and_symlinks() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let path = tmp.path().join("cache");
        private_dir(&path)?;
        private_dir(&path)?;
        let link = tmp.path().join("link");
        symlink(&path, &link)?;
        assert!(private_dir(&link).is_err());
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755))?;
        assert!(private_dir(&path).is_err());
        Ok(())
    }
}
