// Account-enabled public discovery experience, independent of the legacy
// commerce backend. Do not enable seller, payment or approval actions here.
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'business_registration_link.dart';
import 'directory_preview.dart';
import 'nearby_marketplace.dart';
import 'shopper_auth.dart';
import 'shopper_design.dart';
import 'teyza_native_map.dart';

void main(){
  WidgetsFlutterBinding.ensureInitialized();
  configureTeyzaMapbox();
  runApp(const TeyzaAccountsApp());
}

class TeyzaAccountsApp extends StatefulWidget {
  final ShopperSession? session;
  final LatLng? initialPoint;
  final NearbyDirectoryLoader? loader;
  final bool nativeMap;
  final Duration requestSpacing;
  final Future<bool> Function(Uri)? openWebsite;
  final String? initialRoute;
  const TeyzaAccountsApp({super.key,this.session,this.initialPoint,this.loader,
    this.nativeMap=true,this.requestSpacing=const Duration(milliseconds:850),
    this.openWebsite,this.initialRoute});
  @override
  State<TeyzaAccountsApp> createState()=>_TeyzaAccountsAppState();
}
class _TeyzaAccountsAppState extends State<TeyzaAccountsApp>{
  final navigator=GlobalKey<NavigatorState>();
  late final ShopperSession session=widget.session??ShopperSession();
  @override
  void initState(){
    super.initState();
    if(widget.session==null)unawaited(session.restore());
  }
  @override
  void dispose(){
    if(widget.session==null)session.dispose();
    super.dispose();
  }
  Future<void> signup()async{
    final uri=Uri.parse(teyzaBusinessRegistrationUrl);
    var opened=false;
    try{
      opened=await (widget.openWebsite?.call(uri)??launchUrl(uri,mode:LaunchMode.externalApplication));
    }catch(_){/* Keep an actionable failure state. */}
    if(!opened&&mounted){
      final context=navigator.currentContext;
      if(context!=null)ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        const SnackBar(content:Text('Could not open the business registration website. Please try again.')));
    }
  }
  Route<void> accountRoute({String? provider,RouteSettings? settings})=>MaterialPageRoute<void>(
    settings:settings,builder:(_)=>DirectoryAccountPage(session:session,provider:provider,
      onSignup:signup));
  Route<void>? returnRoute(RouteSettings settings){
    final provider=registrationReturnProvider(settings.name??'');
    return provider==null?null:accountRoute(provider:provider,settings:settings);
  }
  Widget directory()=>TeyzaDirectoryScreen(
    initialPoint:widget.initialPoint,loader:widget.loader,
    nativeMap:widget.nativeMap&&teyzaMapboxEnabled,
    requestSpacing:widget.requestSpacing,showPreviewBanner:false,
    onAccount:()=>navigator.currentState?.push(accountRoute()),
    accountAction:ListenableBuilder(listenable:session,builder:(context,_){
      final signedIn=session.idToken!=null&&session.userId!=null&&!session.anonymousShopper;
      return TextButton.icon(key:const ValueKey('directory-header-login'),
        onPressed:()=>navigator.currentState?.push(accountRoute()),
        icon:const Icon(Icons.person_outline_rounded,size:19),
        label:Text(signedIn?'Account':'Login'));
    }));
  @override
  Widget build(BuildContext context)=>MaterialApp(
    title:'Teyza',debugShowCheckedModeBanner:false,theme:TeyzaDesign.theme(),
    navigatorKey:navigator,initialRoute:widget.initialRoute,
    routes:{'/':(_)=>directory()},onGenerateRoute:returnRoute,
    onGenerateInitialRoutes:(name){
      final returned=returnRoute(RouteSettings(name:name));
      return [MaterialPageRoute<void>(settings:const RouteSettings(name:'/'),
        builder:(_)=>directory()),if(returned!=null)returned];
    });
}

class DirectoryAccountPage extends StatefulWidget{
  final ShopperSession session;
  final String? provider;
  final Future<void> Function() onSignup;
  const DirectoryAccountPage({super.key,required this.session,required this.onSignup,this.provider});
  @override
  State<DirectoryAccountPage> createState()=>_DirectoryAccountPageState();
}
class _DirectoryAccountPageState extends State<DirectoryAccountPage>{
  String? error;
  bool running=false;
  String? selectedProvider;
  ShopperSession get session=>widget.session;
  bool get signedIn=>session.idToken!=null&&session.userId!=null&&!session.anonymousShopper;
  Future<void> perform(Future<void> Function() action,{String? provider})async{
    if(running||session.isBusy)return;
    setState((){running=true;error=null;});
    try{
      await action();
      if(mounted&&provider!=null&&signedIn)setState(()=>selectedProvider=provider);
    }catch(e){
      if(mounted)setState(()=>error=authMessage(e));
    }finally{if(mounted)setState(()=>running=false);}
  }
  Widget providerButton(String provider,IconData icon,Future<void> Function() action,bool available){
    final label=registrationProviderLabel(provider);
    final allowed=widget.provider==null||widget.provider==provider;
    return SizedBox(width:double.infinity,child:OutlinedButton.icon(
      key:ValueKey('directory-login-'+provider),
      onPressed:running||session.isBusy||!session.isReady||!available||!allowed?null:()=>perform(action,provider:provider),
      icon:Icon(icon),label:Padding(padding:const EdgeInsets.symmetric(vertical:12),
        child:Text('Continue with '+label))));
  }
  @override
  Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:const Text('My Teyza account')),
    body:SafeArea(child:ListenableBuilder(listenable:session,builder:(context,_){
      final busy=running||session.isBusy;
      final hint=widget.provider;
      return ListView(padding:const EdgeInsets.all(20),children:[
        const Center(child:TeyzaWordmark(width:158)),
        const SizedBox(height:24),
        Text(signedIn?'Welcome to Teyza':'Sign in to Teyza',style:Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height:8),
        if(hint!=null)Text('Use the same '+registrationProviderLabel(hint)+' account you used on the registration website.'),
        if(busy||!session.isReady)const LinearProgressIndicator(),
        if(error!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),
          child:Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error))),
        if(signedIn)...[
          const SizedBox(height:16),
          ListTile(contentPadding:EdgeInsets.zero,leading:const Icon(Icons.verified_user_outlined),
            title:Text(session.name?.trim().isNotEmpty==true?session.name!:'Teyza account'),
            subtitle:Text(session.email??'Signed in')),
          if(hint!=null&&selectedProvider!=hint)
            const Text('To continue with your original registration account, sign out and sign in again using the requested provider.'),
          const Divider(height:32),
          Text('Business registration',style:Theme.of(context).textTheme.titleLarge),
          const SizedBox(height:8),
          const Text('Business approval status is not connected yet. Signing in does not confirm registration or approval.'),
          const SizedBox(height:12),
          OutlinedButton(onPressed:busy?null:()=>perform(session.signOut),
            child:const Text('Sign out')),
        ]else...[
          const Text('Use your existing Teyza sign-in account, or create your shopper sign-in with a supported provider.'),
          const SizedBox(height:16),
          if(session.googleSignInAvailable)providerButton('google',Icons.account_circle_outlined,
            session.signInWithGoogle,session.googleSignInConfigured||session.googleRequest!=null),
          if(session.appleSignInAvailable)providerButton('apple',Icons.apple,session.signInWithApple,true),
          if(session.facebookSignInAvailable)providerButton('facebook',Icons.facebook,session.signInWithFacebook,true),
          if(hint=='apple'&&!session.appleSignInAvailable)
            const Text('Sign in with Apple is available on iPhone. Use your original Apple account there.'),
          const SizedBox(height:12),
          const Text('Browse nearby businesses without signing in.'),
        ],
        const SizedBox(height:24),
        FilledButton.icon(key:const ValueKey('business-signup-website'),onPressed:widget.onSignup,
          icon:const Icon(Icons.storefront_outlined),label:const Padding(
            padding:EdgeInsets.symmetric(vertical:12),child:Text('Register your business'))),
        const SizedBox(height:8),
        const Text('Business signup and verification take place on the website. The online form is being connected.'),
        TextButton(onPressed:()=>Navigator.of(context).popUntil((r)=>r.isFirst),child:const Text('Back to businesses'))
      ]);
    })));
}
