package za.co.teyza.workdocuments;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import io.flutter.embedding.engine.plugins.FlutterPlugin;
import io.flutter.embedding.engine.plugins.activity.ActivityAware;
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding;
import io.flutter.plugin.common.MethodCall;
import io.flutter.plugin.common.MethodChannel;
import io.flutter.plugin.common.PluginRegistry;

public final class WorkDocumentsPlugin implements FlutterPlugin, ActivityAware, MethodChannel.MethodCallHandler, PluginRegistry.ActivityResultListener {
  private static final int PICK=35136, SAVE=35137, LIMIT=524288;
  private MethodChannel channel;
  private ActivityPluginBinding binding;
  private MethodChannel.Result pending;
  private byte[] output;
  @Override public void onAttachedToEngine(FlutterPluginBinding b) {
    channel=new MethodChannel(b.getBinaryMessenger(),"za.co.teyza/work_documents");channel.setMethodCallHandler(this);
  }
  @Override public void onDetachedFromEngine(FlutterPluginBinding b) {channel.setMethodCallHandler(null);finish("Detached");}
  @Override public void onAttachedToActivity(ActivityPluginBinding b){binding=b;b.addActivityResultListener(this);}
  @Override public void onReattachedToActivityForConfigChanges(ActivityPluginBinding b){onAttachedToActivity(b);}
  @Override public void onDetachedFromActivityForConfigChanges(){detach();}
  @Override public void onDetachedFromActivity(){detach();finish("Activity closed");}
  private void detach(){if(binding!=null)binding.removeActivityResultListener(this);binding=null;}
  private void finish(String message){if(pending!=null){pending.error("PDF",message,null);pending=null;}output=null;}
  @Override public void onMethodCall(MethodCall call,MethodChannel.Result reply){
    if(binding==null||pending!=null){reply.error("PDF","Document picker unavailable",null);return;}
    if(!call.method.equals("pickPdf")&&!call.method.equals("savePdf")){reply.notImplemented();return;}
    boolean save=call.method.equals("savePdf");
    if(save&&(!(call.arguments instanceof byte[])||((byte[])call.arguments).length<1||((byte[])call.arguments).length>LIMIT)){reply.error("PDF","Invalid PDF",null);return;}
    pending=reply;output=save?(byte[])call.arguments:null;
    try{
      Intent i=new Intent(save?Intent.ACTION_CREATE_DOCUMENT:Intent.ACTION_OPEN_DOCUMENT);
      i.setType("application/pdf");i.addCategory(Intent.CATEGORY_OPENABLE);
      if(save)i.putExtra(Intent.EXTRA_TITLE,"Teyza-CV.pdf");
      binding.getActivity().startActivityForResult(i,save?SAVE:PICK);
    }catch(Exception e){finish("Document picker unavailable");}
  }
  @Override public boolean onActivityResult(int code,int result,Intent data){
    if((code!=PICK&&code!=SAVE)||pending==null)return false;
    MethodChannel.Result response=pending;pending=null;
    byte[] bytes=output;output=null;
    if(result!=Activity.RESULT_OK||data==null||data.getData()==null){response.success(code==SAVE?false:null);return true;}
    try{
      Uri uri=data.getData();
      if(code==SAVE){
        try(OutputStream out=binding.getActivity().getContentResolver().openOutputStream(uri,"wt")){if(out==null||bytes==null)throw new Exception();out.write(bytes);}
        response.success(true);
      }else{
        try(InputStream in=binding.getActivity().getContentResolver().openInputStream(uri);ByteArrayOutputStream out=new ByteArrayOutputStream()){
          if(in==null)throw new Exception();
          byte[] buf=new byte[8192];int n;
          while((n=in.read(buf))!=-1){if(out.size()+n>LIMIT)throw new Exception();out.write(buf,0,n);}
          if(out.size()==0)throw new Exception();response.success(out.toByteArray());
        }
      }
    }catch(Exception e){response.error("PDF","Unable to read or save PDF (maximum 512 KB)",null);}
    return true;
  }
}
