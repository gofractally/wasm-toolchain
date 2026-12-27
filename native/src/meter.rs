//! One budget per build. Commands run sequentially, so pass exactly the
//! remaining balance to each fresh Store, including the linker.
use crate::sandbox::{Policy, Scratch};
use std::time::{Duration, Instant};
use wasmtime::{CallHook, InstancePre, ResourceLimiter, Result, Store, Trap};
use wasmtime_wasi::{I32Exit, p1::WasiP1Ctx};

pub struct Job {
    pub wasi: WasiP1Ctx,
    memory: u64,
    limit: Option<u64>,
    disk_peak: u64,
}

impl ResourceLimiter for Job {
    fn memory_growing(
        &mut self,
        current: usize,
        desired: usize,
        maximum: Option<usize>,
    ) -> Result<bool> {
        if maximum.is_some_and(|n| desired > n) {
            return Ok(false);
        }
        let growth = (desired - current) as u64;
        let cap = self.limit.unwrap_or(u64::MAX);
        self.memory = self
            .memory
            .checked_add(growth)
            .filter(|n| *n <= cap)
            .ok_or_else(|| {
                wasmtime::format_err!("compiler linear memory limit exceeded ({cap} bytes)")
            })?;
        Ok(true)
    }

    fn memory_grow_failed(&mut self, err: wasmtime::Error) -> Result<()> {
        Err(err)
    }

    fn table_growing(&mut self, _: usize, _: usize, _: Option<usize>) -> Result<bool> {
        Ok(true)
    }
}

#[derive(Default)]
pub struct Budget {
    pub policy: Policy,
    used: u64,
    peak: u64,
    pub disk_peak: u64,
}

impl Budget {
    pub fn new(policy: Policy) -> Self {
        Self {
            policy,
            ..Self::default()
        }
    }

    pub fn report(&self, build: usize) {
        let p = self.policy;
        if p.guarded() || p.metered() {
            let mut line = format!("build={build}");
            if p.metered() {
                line.push_str(&format!(" gas_used={}", self.used));
            }
            if let Some(cap) = p.gas {
                line.push_str(&format!(" gas_limit={cap}"));
            }
            if p.metered() || p.memory.is_some() {
                line.push_str(&format!(" wasm_peak_bytes={}", self.peak));
            }
            if let Some(cap) = p.memory {
                line.push_str(&format!(" wasm_limit_bytes={cap}"));
            }
            if let Some(cap) = p.disk {
                line.push_str(&format!(
                    " disk_peak_bytes={} disk_limit_bytes={cap}",
                    self.disk_peak
                ));
            }
            eprintln!("{line}");
        }
    }

    pub fn invoke(
        &mut self,
        command: &InstancePre<Job>,
        wasi: WasiP1Ctx,
        scratch: Option<&Scratch>,
    ) -> Result<Duration> {
        let policy = self.policy;
        let job = Job {
            wasi,
            memory: 0,
            limit: policy.memory,
            disk_peak: 0,
        };
        let mut store = Store::new(command.module().engine(), job);
        if policy.memory.is_some() || policy.metered() {
            store.limiter(|job| job);
        }
        let balance = policy.gas.unwrap_or(u64::MAX).saturating_sub(self.used);
        // Wasmtime can return normally when a final instruction overdraws
        // the balance. get_fuel() then saturates at zero. Reserve one extra
        // unit to distinguish a build exactly at its limit from an overrun.
        let injected = balance.saturating_add(1);
        if policy.metered() {
            wasmtime::ensure!(balance != 0, "compiler gas limit exhausted");
            store.set_fuel(injected)?;
        }
        if let Some(scratch) = scratch {
            let guard = scratch.clone();
            store.call_hook(move |mut state, event| {
                if matches!(event, CallHook::ReturningFromHost) {
                    let bytes = guard.check().map_err(|e| wasmtime::format_err!("{e:#}"))?;
                    let peak = &mut state.data_mut().disk_peak;
                    *peak = (*peak).max(bytes);
                }
                Ok(())
            });
        }
        let result = command
            .instantiate(&mut store)
            .and_then(|instance| instance.get_typed_func::<(), ()>(&mut store, "_start"))
            .and_then(|start| {
                let clock = Instant::now();
                match start.call(&mut store, ()) {
                    Err(err) if !matches!(err.downcast_ref::<I32Exit>(), Some(I32Exit(0))) => {
                        Err(err)
                    }
                    _ => Ok(clock.elapsed()),
                }
            });
        self.peak = self.peak.max(store.data().memory);
        self.disk_peak = self.disk_peak.max(store.data().disk_peak);
        if policy.metered() {
            let exhausted = matches!(
                result.as_ref().err().and_then(|e| e.downcast_ref::<Trap>()),
                Some(Trap::OutOfFuel)
            );
            let remaining = if exhausted { 0 } else { store.get_fuel()? };
            self.used = self
                .used
                .saturating_add(injected.saturating_sub(remaining).min(balance));
            wasmtime::ensure!(!exhausted && remaining != 0, "compiler gas limit exhausted");
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasmtime::{Config, Engine, Linker, Module};
    use wasmtime_wasi::WasiCtxBuilder;

    fn fixture() -> Result<InstancePre<Job>> {
        // (module (memory 1) (func (export "_start") i32.const 1 memory.grow drop))
        let engine = Engine::new(Config::new().consume_fuel(true))?;
        let module = Module::from_binary(
            &engine,
            &[
                0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 3, 1, 0, 1, 7, 10,
                1, 6, 95, 115, 116, 97, 114, 116, 0, 0, 10, 9, 1, 7, 0, 65, 1, 64, 0, 26, 11,
            ],
        )?;
        Linker::new(&engine).instantiate_pre(&module)
    }

    fn wasi() -> WasiP1Ctx {
        WasiCtxBuilder::new().build_p1()
    }

    #[test]
    fn gas_is_shared_by_steps_and_reset_only_between_builds() -> Result<()> {
        let cmd = fixture()?;
        let mut sample = Budget::new(Policy {
            measure: true,
            ..Policy::default()
        });
        sample.invoke(&cmd, wasi(), None)?;
        assert!(sample.used > 1);
        assert_eq!(sample.peak, 2 << 16);
        let cap = 2 * sample.used - 1;
        let policy = Policy {
            gas: Some(cap),
            ..Policy::default()
        };
        let mut budget = Budget::new(policy);
        budget.invoke(&cmd, wasi(), None)?;
        let error = budget.invoke(&cmd, wasi(), None).unwrap_err();
        assert!(format!("{error:#}").contains("gas limit exhausted"));
        assert_eq!(budget.used, cap);
        assert!(budget.invoke(&cmd, wasi(), None).is_err());
        Budget::new(policy).invoke(&cmd, wasi(), None)?;
        let mut exact = Budget::new(Policy {
            gas: Some(sample.used),
            ..Policy::default()
        });
        exact.invoke(&cmd, wasi(), None)?;
        assert_eq!(exact.used, sample.used);
        Ok(())
    }

    #[test]
    fn memory_limit_covers_instantiation_and_growth() -> Result<()> {
        let cmd = fixture()?;
        for bytes in [1, 65536] {
            let mut budget = Budget::new(Policy {
                memory: Some(bytes),
                measure: true,
                ..Policy::default()
            });
            let error = budget.invoke(&cmd, wasi(), None).unwrap_err();
            assert!(format!("{error:#}").contains("memory limit exceeded"));
        }
        Ok(())
    }
}
