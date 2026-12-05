package main
import("errors";"os";"path/filepath";"runtime";"syscall";"unsafe";"github.com/gnolang/gno/tm2/pkg/crypto/secp256k1")
type blob struct { Size uint32; Data *byte }
func protect(input []byte, decrypt bool) ([]byte,error) {
 if len(input)==0 {return nil,errors.New("empty key data")}
 in:=blob{uint32(len(input)),&input[0]}; var out blob
 name:="CryptProtectData"; if decrypt {name="CryptUnprotectData"}
 ok,_,err:=syscall.NewLazyDLL("crypt32.dll").NewProc(name).Call(uintptr(unsafe.Pointer(&in)),0,0,0,0,1,uintptr(unsafe.Pointer(&out)))
 runtime.KeepAlive(input)
 if ok==0 {return nil,err}
 defer syscall.NewLazyDLL("kernel32.dll").NewProc("LocalFree").Call(uintptr(unsafe.Pointer(out.Data)))
 return append([]byte(nil),unsafe.Slice(out.Data,int(out.Size))...),nil
}

func loadKey(action string)(secp256k1.PrivKeySecp256k1,error){
 path:=os.Getenv("GNO_REPORTER_KEY_PATH")
 if path=="" || !filepath.IsAbs(path) {return secp256k1.PrivKeySecp256k1{},errors.New("absolute external GNO_REPORTER_KEY_PATH required")}
 raw,err:=os.ReadFile(path)
 if errors.Is(err,os.ErrNotExist) && action=="init" {
   key:=secp256k1.GenPrivKey()
   encrypted,e:=protect(key[:],false);if e!=nil{return secp256k1.PrivKeySecp256k1{},e}
   if e=os.MkdirAll(filepath.Dir(path),0700);e!=nil{return secp256k1.PrivKeySecp256k1{},e}
   f,e:=os.OpenFile(path,os.O_WRONLY|os.O_CREATE|os.O_EXCL,0600);if e!=nil{return secp256k1.PrivKeySecp256k1{},e}
   _,e=f.Write(encrypted);f.Close();if e!=nil{return secp256k1.PrivKeySecp256k1{},e};raw=encrypted;err=nil
 }
 if err!=nil{return secp256k1.PrivKeySecp256k1{},errors.New("reporter key unavailable; run local setup")}
 decrypted,err:=protect(raw,true);if err!=nil{return secp256k1.PrivKeySecp256k1{},errors.New("cannot unlock reporter key for this Windows user")}
 defer clear(decrypted)
 if len(decrypted)!=32 {return secp256k1.PrivKeySecp256k1{},errors.New("invalid reporter key length")}
 var key secp256k1.PrivKeySecp256k1;copy(key[:],decrypted)
 return key,nil
}
