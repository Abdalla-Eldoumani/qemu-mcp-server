ENTRY(_start)
SECTIONS {
    . = 0x40080000;
    .text : { *(.text*) *(.rodata*) }
    .data : ALIGN(4096) { *(.data*) *(.bss*) }
    . = ALIGN(16) + 0x4000;
    stack_top = .;
}
