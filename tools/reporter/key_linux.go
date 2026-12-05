package main
import("encoding/hex";"errors";"os";"github.com/gnolang/gno/tm2/pkg/crypto/secp256k1")
func loadKey(action string)(secp256k1.PrivKeySecp256k1,error){
 var key secp256k1.PrivKeySecp256k1
 raw,err:=hex.DecodeString(os.Getenv("GNO_REPORTER_KEY_HEX"));defer clear(raw)
 if err!=nil||len(raw)!=32{return key,errors.New("dedicated Onyx reporter runtime secret is missing")}
 copy(key[:],raw);return key,nil
}
