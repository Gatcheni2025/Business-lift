import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

/// Independent directory information, never an approval, a stock catalogue,
/// evidence of operating hours, or a verified contact.
class DirectoryProfileInfo {
  final String overview;
  final List<String> categoryExamples;
  final ReviewedDirectoryPhoto? photo;
  const DirectoryProfileInfo({required this.overview, required this.categoryExamples, this.photo});

  factory DirectoryProfileInfo.describe({required String name, required String area,
    required String categoryLabel, required String group, ReviewedDirectoryPhoto? photo}) {
    final locality = area.trim().isEmpty ? '' : ' in '+area.trim();
    final examples = switch (group) {
      'spaza' => const ['Groceries', 'Everyday essentials'],
      'food' => const ['Food & beverages'],
      'beauty' => const ['Beauty & personal care'],
      'retail' => const ['Retail products'],
      'wholesale' => const ['Wholesale & bulk supply'],
      'manufacturing' => const ['Manufacturing & supply'],
      'home' => const ['Home & repair services'],
      'auto' => const ['Automotive services & supplies'],
      'professional' => const ['Professional & business services'],
      'logistics' => const ['Transport & logistics'],
      'events' => const ['Events & entertainment'],
      _ => const <String>[],
    };
    return DirectoryProfileInfo(
      overview: name.trim()+' is listed in the '+categoryLabel.trim()+' category'+locality+'. '
        'This directory information has not yet been confirmed by the business owner.',
      categoryExamples: examples, photo: photo);
  }
}

/// Only a reviewed, exact-place, first-party-hosted image may be displayed.
/// The existing directory has no such feed yet. Legacy provider photo URLs,
/// generic brand logos, scraped images and external hotlinks are not accepted.
class ReviewedDirectoryPhoto {
  final String url, credit, licence;
  final Uri source;
  const ReviewedDirectoryPhoto._(this.url,this.credit,this.licence,this.source);

  static ReviewedDirectoryPhoto? parse(String id, Object? value) {
    if (!RegExp(r'^ovt_[a-f0-9]{64}$').hasMatch(id) || value is! Map ||
        value['reviewed'] != true || value['placeId'] != id) return null;
    final url = value['url'], credit = value['credit'], licence = value['licence'], source = value['source'];
    if (url is! String || credit is! String || licence is! String || source is! String ||
        credit.trim().isEmpty || credit.length > 160 || source.length > 500 ||
        !const ['Owner permission','CC0','CC BY 4.0','CC BY-SA 4.0'].contains(licence)) return null;
    final prefix = 'https://teyza.co.za/public-directory-photos/'+id+'-';
    if (!url.startsWith(prefix) || !RegExp(r'^[a-f0-9]{64}\.jpg$').hasMatch(url.substring(prefix.length))) return null;
    final uri = Uri.tryParse(source);
    if (uri == null || uri.scheme != 'https' || uri.host.isEmpty || uri.userInfo.isNotEmpty ||
        uri.port != 443) return null;
    return ReviewedDirectoryPhoto._(url,credit.trim(),licence,uri);
  }
}

class DirectoryProfileArtwork extends StatelessWidget {
  final ReviewedDirectoryPhoto? photo;
  final Widget fallback;
  const DirectoryProfileArtwork({super.key, required this.photo, required this.fallback});
  Widget illustration() => Stack(fit: StackFit.expand, children: [
    fallback,
    const Positioned(left: 8, bottom: 8, child: ColoredBox(color: Colors.white,
      child: Padding(padding: EdgeInsets.symmetric(horizontal: 6,vertical: 3),
        child: Text('Category illustration',style:TextStyle(fontSize:10))))),
  ]);
  @override Widget build(BuildContext context) {
    final reviewed = photo;
    if (reviewed == null) return illustration();
    return Image.network(reviewed.url,fit:BoxFit.cover,width:double.infinity,
      cacheWidth:720,
      frameBuilder: (_,child,frame,sync) => frame == null && !sync ? illustration() : child,
      errorBuilder: (_,__,___) => illustration());
  }
}

class DirectoryPhotoCredit extends StatelessWidget {
  final ReviewedDirectoryPhoto photo;
  const DirectoryPhotoCredit({super.key,required this.photo});
  @override Widget build(BuildContext context) => Align(alignment:Alignment.centerLeft,child:TextButton(
    onPressed: () async {
      bool opened=false;
      try { opened=await launchUrl(photo.source,mode:LaunchMode.externalApplication); } catch (_) {}
      if (!opened && context.mounted) ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content:Text('Image source could not open.')));
    },
    child: Text('Photo: '+photo.credit+' · '+photo.licence+' · Source',style:const TextStyle(fontSize:11))));
}

const updateBusinessTitle = 'Update your business on Teyza';
const updateBusinessVoucher = 'Claim your R1,188 listing voucher';
const updateBusinessBenefits = 'Help more customers discover your business, connect with local suppliers and support jobs, trade and small-business growth in South Africa.';
const updateBusinessTerms = 'Eligible businesses can receive 12 months of business listing (normally R99 per month) after approval and voucher redemption. Selling and advertising remain optional paid services.';
