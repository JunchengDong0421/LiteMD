//go:build windows

package main

import (
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var (
	procOpenFileById              = kernel32.NewProc("OpenFileById")
	procGetFinalPathNameByHandleW = kernel32.NewProc("GetFinalPathNameByHandleW")
)

const (
	fileReadAttributes     = 0x0080
	fileShareAll           = syscall.FILE_SHARE_READ | syscall.FILE_SHARE_WRITE | syscall.FILE_SHARE_DELETE
	fileFlagBackupSemantic = 0x02000000
	fileNameNormalized     = 0x0
)

type fileIdentity struct {
	VolumeSerial uint32
	FileIndex    uint64
}

// FILE_ID_DESCRIPTOR (24 bytes on x64: 4 + 4 + 16-byte union)
type fileIDDescriptor struct {
	Size   uint32
	Type   uint32 // 0 = FileIdType
	FileID uint64
	_pad   uint64
}

func getFileIdentity(path string) (fileIdentity, bool) {
	pPtr, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return fileIdentity{}, false
	}
	h, err := syscall.CreateFile(pPtr, fileReadAttributes, fileShareAll, nil, syscall.OPEN_EXISTING, fileFlagBackupSemantic, 0)
	if err != nil || h == syscall.InvalidHandle {
		return fileIdentity{}, false
	}
	defer syscall.CloseHandle(h)

	var info syscall.ByHandleFileInformation
	if err := syscall.GetFileInformationByHandle(h, &info); err != nil {
		return fileIdentity{}, false
	}
	idx := (uint64(info.FileIndexHigh) << 32) | uint64(info.FileIndexLow)
	if idx == 0 {
		return fileIdentity{}, false
	}
	return fileIdentity{VolumeSerial: info.VolumeSerialNumber, FileIndex: idx}, true
}

func cleanWinFinalPath(raw string) string {
	if rest, ok := strings.CutPrefix(raw, `\\?\UNC\`); ok {
		return `\\` + rest
	}
	if rest, ok := strings.CutPrefix(raw, `\\?\`); ok {
		return rest
	}
	return raw
}

func resolvePathByFileID(hintPath string, volSerial uint32, fileIndex uint64) (string, bool) {
	if fileIndex == 0 || hintPath == "" {
		return "", false
	}
	if procOpenFileById.Find() != nil || procGetFinalPathNameByHandleW.Find() != nil {
		return "", false
	}
	vol := filepath.VolumeName(hintPath)
	if vol == "" {
		return "", false
	}
	volRoot := vol + `\`
	rootPtr, err := syscall.UTF16PtrFromString(volRoot)
	if err != nil {
		return "", false
	}
	// Opening the volume root directory with FILE_READ_ATTRIBUTES + FILE_FLAG_BACKUP_SEMANTICS requires no admin privileges.
	hVol, err := syscall.CreateFile(rootPtr, fileReadAttributes, fileShareAll, nil, syscall.OPEN_EXISTING, fileFlagBackupSemantic, 0)
	if err != nil || hVol == syscall.InvalidHandle {
		return "", false
	}
	defer syscall.CloseHandle(hVol)

	desc := fileIDDescriptor{
		Size:   uint32(unsafe.Sizeof(fileIDDescriptor{})),
		Type:   0, // FileIdType
		FileID: fileIndex,
	}
	hFileRaw, _, _ := procOpenFileById.Call(
		uintptr(hVol),
		uintptr(unsafe.Pointer(&desc)),
		fileReadAttributes,
		fileShareAll,
		0,
		fileFlagBackupSemantic,
	)
	hFile := syscall.Handle(hFileRaw)
	if hFile == 0 || hFile == syscall.InvalidHandle {
		return "", false
	}
	defer syscall.CloseHandle(hFile)

	// Guard against volume letter reassignment by verifying VolumeSerialNumber matches.
	if volSerial != 0 {
		var info syscall.ByHandleFileInformation
		if err := syscall.GetFileInformationByHandle(hFile, &info); err != nil || info.VolumeSerialNumber != volSerial {
			return "", false
		}
	}

	buf := make([]uint16, 4096)
	n, _, _ := procGetFinalPathNameByHandleW.Call(
		uintptr(hFile),
		uintptr(unsafe.Pointer(&buf[0])),
		uintptr(len(buf)),
		fileNameNormalized,
	)
	if n == 0 || n >= uintptr(len(buf)) {
		return "", false
	}
	resolved := cleanWinFinalPath(syscall.UTF16ToString(buf[:n]))
	if resolved == "" {
		return "", false
	}
	return resolved, true
}
