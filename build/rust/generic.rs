#![no_std]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { loop {} }

trait Price {
    fn price(&self, units: u32) -> u32;
}
struct Rate<const BPS: u32>(u32);
impl<const BPS: u32> Price for Rate<BPS> {
    fn price(&self, units: u32) -> u32 {
        let total = units.saturating_mul(self.0);
        total.saturating_sub(((total as u64 * BPS as u64) / 10000) as u32)
    }
}
#[inline(never)]
fn basket<T: Price, const N: usize>(rate: T, counts: [u32; N]) -> u32 {
    counts.iter().map(|&n| rate.price(n)).fold(0, u32::saturating_add)
}
#[no_mangle]
pub extern "C" fn quote(a: u32, b: u32, c: u32) -> u32 {
    let mut counts = [a, b, c, a.saturating_add(b), c / 2];
    counts.sort_unstable();
    let primary = basket(Rate::<250>(17), counts);
    let secondary = basket(Rate::<1234>(9), [a, b, c]);
    primary.saturating_add(secondary)
}
