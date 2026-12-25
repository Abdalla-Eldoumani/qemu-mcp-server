// The guest the tests and the demo boot. It prints 41 lines, then counts how often Enter is pressed.
//
// aarch64-linux-gnu-gcc -O1 -ffreestanding -static -nostdlib -mgeneral-regs-only \
//   -Wl,-z,max-page-size=4096,--build-id=none -T link.ld start.S main.c -o guest.elf

#define UART ((volatile unsigned *)0x09000000)
#define FLAGS 6
#define NOTHING_RECEIVED 16
#define CANNOT_SEND 32

// link.ld puts it at 0x40081000, where the tests look for it.
volatile unsigned long presses;

static void put(char c) {
    while (UART[FLAGS] & CANNOT_SEND);
    UART[0] = c;
}

static char get(void) {
    while (UART[FLAGS] & NOTHING_RECEIVED);
    return UART[0];
}

static void print(const char *s) {
    while (*s) put(*s++);
}

static void print_number(unsigned long n) {
    if (n > 9) print_number(n / 10);
    put('0' + n % 10);
}

int main(void) {
    for (int i = 1; i <= 40; i++) {
        print("boot step ");
        print_number(i);
        print(" of 40\n");
    }
    print("ready\n");

    for (;;) {
        char c = get();
        if (c != '\n' && c != '\r') continue;
        presses++;
        print("presses: ");
        print_number(presses);
        print("\n");
    }
}
