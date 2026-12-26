//! Queue policy shared by the two Worker long-poll endpoints.
//! No allocation, host imports, secrets or JS clock in the module.
#![cfg_attr(target_arch = "wasm32", no_std)]

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

/// Keep the first retry quick. Interactive controls have a tighter latency budget.
/// Never sleep past the client's deadline, even on a slow D1 read.
#[unsafe(no_mangle)]
pub extern "C" fn retry_ms(empty_count: u32, remaining_ms: u32, control: u32) -> u32 {
    let cap = if control == 0 { 3000 } else { 1500 };
    empty_count
        .clamp(1, 3)
        .saturating_mul(1000)
        .min(cap)
        .min(remaining_ms)
}

// Split the two target ranges so SQLite can merge two ordered index walks.
// The caller always supplies a non-empty desktop id. Bind it once, never interpolate.
// Legacy records came first on ties in the original queue index walk.
const SQL: &str = "SELECT doc, created_at FROM remote_commands
      WHERE status = ?1 AND lane = ?2 AND target_desktop_id = ''
    UNION ALL
    SELECT doc, created_at FROM remote_commands
      WHERE status = ?1 AND lane = ?2 AND target_desktop_id = ?3
    ORDER BY created_at ASC LIMIT ?4";

#[unsafe(no_mangle)]
pub extern "C" fn queue_sql_ptr() -> *const u8 {
    SQL.as_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn queue_sql_len() -> usize {
    SQL.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds_and_deadlines() {
        for lane in [0, 1] {
            for budget in [0, 150, 1000, 12000, 20000] {
                let mut left = budget;
                let mut reads = 1;
                while left > 0 {
                    let pause = retry_ms(reads, left, lane);
                    assert!((1..=left.min(if lane == 1 { 1500 } else { 3000 })).contains(&pause));
                    left -= pause;
                    reads += 1;
                }
                if budget == 12000 {
                    assert_eq!(reads, if lane == 0 { 6 } else { 10 });
                }
            }
        }
    }
}
