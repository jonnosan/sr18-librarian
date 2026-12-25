/*
 * SR-18 firmware V2.07: a SysEx monitor (ping, peek, poke, call) added to Alesis' 1.02.
 *
 * Position-independent. build.py puts it over 512 bytes of assert texts in the app's image (it then runs at
 * 0x004255e4), points a JUMP.L at 0x0000d39e to _tramp, lets the MIDI parser accept command 08, and changes the
 * version text. Addresses are those of app 1.02, all from the image.
 *
 * Wire (replies use the SR18 header for now):
 *   08 00                         -> 08 40 <ver> <sig>            ping
 *   08 01 a0..a4 n0 n1            -> 08 41 a0..a4 n0 n1 <2n nibs>  peek
 *   08 02 a0..a4 n0 n1 <2n nibs>  -> 08 42 a0..a4 <sum7>          poke
 *   08 03 a0..a4                  -> 08 43 d0..d4                 call
 *   08 <other>                    -> 08 7F <op>                   error
 * Numbers 7-bit LSB-first (addr 5 bytes, len 2); data bytes as nibble pairs, high first.
 */

	.text

	.equ	UART_TX,   0x0001569c	/* send one byte, R0 = byte; main-loop safe */
	.equ	END_BACKUP,0x0000d790	/* dispatcher's original buf[0]==6 handler */
	.equ	EPILOGUE,  0x0000d91e	/* dispatcher's epilogue (restores frame, returns) */
	.equ	MON_VER,   0x01		/* this monitor's version */
	.equ	MON_SIG,   0x4d		/* 'M' */

/* ================= trampoline (JUMP.L target from FUN_d368, the 0x10000000 SysEx handler) =========
 * Hooked at runtime 0xd39e (image 0xd3b2), replacing `CC=R0==R1; IF !CC JUMP 0xd37a`. There the firmware has
 * already loaded R0 = 7, R1 = buf[0], P5 = the {bufptr,length} struct. This is the dispatcher that runs in NORMAL
 * mode and reaches OnPropetySysEx for a 0x07 batch; we add: buf[0] == 8 -> the monitor. buf[0] == 7 resumes the
 * original path (jump to 0xd3a2: R0=P5; CALL OnPropetySysEx); anything else returns as before (0xd37a).
 */
	.global	_tramp
_tramp:
	CC = R1 == R0;			/* buf[0] == 7 ? (R0 is still 7 from the firmware) */
	IF !CC JUMP .Lnot7;
	P1.L = 0xd3a2;			/* ==7: resume the stock property path */
	P1.H = 0x0000;
	JUMP (P1);
.Lnot7:
	R2 = 8;
	CC = R1 == R2;
	IF !CC JUMP .Lign;		/* not 7, not 8 -> ignore, as stock does */
	R1 = P5;			/* ==8: the monitor (R1 = bufstruct) */
	CALL _monitor;
	P1.L = 0xd3a8;			/* return via FUN_d368's epilogue */
	P1.H = 0x0000;
	JUMP (P1);
.Lign:
	P1.L = 0xd37a;			/* FUN_d368's not-ours return path */
	P1.H = 0x0000;
	JUMP (P1);

/* ================= _monitor(R0 = context (unused), R1 = bufstruct) =============== */
	.global	_monitor
_monitor:
	LINK 0x10;
	[--SP] = (R7:4, P5:3);
	P1 = R1;
	P3 = [P1 + 0];			/* P3 = bufptr -> buffer[0] = cmd (8) */
	R7 = B[P3 + 1] (Z);		/* R7 = op */

	CC = R7 == 0; IF CC JUMP .Lping;
	CC = R7 == 1; IF CC JUMP .Lpeek;
	CC = R7 == 2; IF CC JUMP .Lpoke;
	CC = R7 == 3; IF CC JUMP .Lcall;

/* ---- error: 7F <op> ---- */
	CALL _reply_head;
	R0 = 0x7f (Z); CALL _tx;
	R0 = R7;       CALL _tx;
	JUMP .Lfin;

/* ---- ping: 40 <ver> <sig> ---- */
.Lping:
	CALL _reply_head;
	R0 = 0x40 (Z); CALL _tx;
	R0 = MON_VER;  CALL _tx;
	R0 = MON_SIG (Z); CALL _tx;
	JUMP .Lfin;

/* ---- peek: 41 a0..a4 n0 n1 <2n nibbles> ---- */
.Lpeek:
	P0 = P3; P0 += 2;		/* -> a0 */
	CALL _dec5;  R4 = R0;		/* addr (P0 += 5) */
	CALL _dec2;  R5 = R0;		/* n    (P0 += 2) */
	CALL _reply_head;
	R0 = 0x41 (Z); CALL _tx;
	R0 = R4; CALL _emit5;
	R0 = R5; CALL _emit2;
	P4 = R4;			/* read pointer (P4 = callee-saved) */
.Lpeek_loop:
	CC = R5 == 0; IF CC JUMP .Lfin;
	R6 = B[P4++] (Z);		/* byte in R6 (callee-saved): _tx->0x1569c clobbers R0-R3, so R1 would be lost */
	R0 = R6 >> 4;        CALL _tx;	/* high nibble (byte is 0..255, >>4 -> 0..15) */
	R0 = R6 << 28;
	R0 = R0 >> 28;       CALL _tx;	/* low nibble (R6 survives the high-nibble _tx) */
	R5 += -1;
	JUMP .Lpeek_loop;

/* ---- poke: 02 ... -> 42 a0..a4 <sum7> ---- */
.Lpoke:
	P0 = P3; P0 += 2;
	CALL _dec5;  R4 = R0;		/* addr */
	CALL _dec2;  R5 = R0;		/* n; P0 -> first nibble */
	P4 = R4;			/* write pointer */
	R6 = 0;				/* 7-bit sum */
.Lpoke_loop:
	CC = R5 == 0; IF CC JUMP .Lpoke_done;
	R0 = B[P0++] (Z);		/* high nibble */
	R0 <<= 4;
	R1 = B[P0++] (Z);		/* low nibble */
	R1 <<= 28; R1 >>= 28;
	R0 = R0 | R1;
	R0 = R0.B (Z);
	B[P4++] = R0;
	R6 = R6 + R0;
	R5 += -1;
	JUMP .Lpoke_loop;
.Lpoke_done:
	CALL _reply_head;
	R0 = 0x42 (Z); CALL _tx;
	R0 = R4; CALL _emit5;
	R0 = R6 << 25;
	R0 = R0 >> 25; CALL _tx;		/* sum & 0x7f */
	JUMP .Lfin;

/* ---- call: 03 a0..a4 -> 43 d0..d4 ---- */
.Lcall:
	P0 = P3; P0 += 2;
	CALL _dec5;  R4 = R0;		/* target */
	P1 = R4;
	R0 = 0; R1 = 0;
	CALL (P1);
	R4 = R0;			/* d0 */
	CALL _reply_head;
	R0 = 0x43 (Z); CALL _tx;
	R0 = R4; CALL _emit5;
	JUMP .Lfin;

.Lfin:
	R0 = 0xf7 (Z); CALL _tx;		/* end of SysEx */
	(R7:4, P5:3) = [SP++];
	UNLINK;
	RTS;

/* ================= helpers ================= */

/* _tx: send R0 (one 7-bit byte). Preserves R4-R7, P3-P5 (UART_TX is ABI-clean). */
_tx:
	[--SP] = RETS;
	P1.L = 0x569c;		/* UART_TX = 0x1569c */
	P1.H = 0x0001;
	CALL (P1);
	RETS = [SP++];
	RTS;

/* _reply_head: F0 00 00 0E 2D 08 */
_reply_head:
	[--SP] = RETS;
	R0 = 0xf0 (Z); CALL _tx;
	R0 = 0x00 (Z); CALL _tx;
	R0 = 0x00 (Z); CALL _tx;
	R0 = 0x0e (Z); CALL _tx;
	R0 = 0x2d (Z); CALL _tx;
	R0 = 0x08 (Z); CALL _tx;
	RETS = [SP++];
	RTS;

/* _emit5: R0 as 5 bytes, 7 bits each, LSB first. */
_emit5:
	[--SP] = RETS;
	[--SP] = (R7:6);
	R6 = R0;
	R7 = 5;
.Lemit5_loop:
	R0 = R6 << 25;
	R0 = R0 >> 25;			/* low 7 bits */
	CALL _tx;
	R6 >>= 7;
	R7 += -1;
	CC = R7 == 0;
	IF !CC JUMP .Lemit5_loop;
	(R7:6) = [SP++];
	RETS = [SP++];
	RTS;

/* _emit2: R0 as 2 bytes, 7 bits each, LSB first. */
_emit2:
	[--SP] = RETS;
	[--SP] = (R7:6);
	R6 = R0;
	R0 = R6 << 25; R0 = R0 >> 25; CALL _tx;
	R6 >>= 7;
	R0 = R6 << 25; R0 = R0 >> 25; CALL _tx;
	(R7:6) = [SP++];
	RETS = [SP++];
	RTS;

/* _dec5: 5 bytes at P0 (LSB first, 7 bits each) -> R0; P0 += 5. */
_dec5:
	R0 = B[P0++] (Z);
	R1 = B[P0++] (Z); R1 <<= 7;  R0 = R0 | R1;
	R1 = B[P0++] (Z); R1 <<= 14; R0 = R0 | R1;
	R1 = B[P0++] (Z); R1 <<= 21; R0 = R0 | R1;
	R1 = B[P0++] (Z); R1 <<= 28; R0 = R0 | R1;
	RTS;

/* _dec2: 2 bytes at P0 (LSB first, 7 bits each) -> R0; P0 += 2. */
_dec2:
	R0 = B[P0++] (Z);
	R1 = B[P0++] (Z); R1 <<= 7; R0 = R0 | R1;
	RTS;

	.end
