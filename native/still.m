#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#include <sys/stat.h>
#include <sys/resource.h>
#include <unistd.h>
#include <math.h>
#include <mpv/client.h>

static mpv_node *item(mpv_node *map, const char *key) {
  if(map->format!=MPV_FORMAT_NODE_MAP)return NULL;
  mpv_node_list *list=map->u.list;
  for(int n=0;n<list->num;n++) if(!strcmp(list->keys[n],key))return &list->values[n];
  return NULL;
}
static int number(mpv_node *map,const char *k) {
  mpv_node *v=item(map,k);return v&&v->format==MPV_FORMAT_INT64?(int)v->u.int64:0;
}
static int waitFrame(mpv_handle *m,double timeout) {
  const int64_t end=mpv_get_time_us(m)+(int64_t)(timeout*1000000.);
  for(int i=0;i<100;i++){
    double left=(end-mpv_get_time_us(m))/1000000.;
    if(left<=0)return 0;
    int e=mpv_wait_event(m,left)->event_id;
    if(e==MPV_EVENT_PLAYBACK_RESTART)return 1;
    if(e==MPV_EVENT_SHUTDOWN||e==MPV_EVENT_NONE||e==MPV_EVENT_END_FILE)return 0;
  }
  return 0;
}
static NSData *jpeg(mpv_node *out, double *score, uint8_t *sample){
  int w=number(out,"w"),h=number(out,"h"),step=number(out,"stride");
  mpv_node *raw=item(out,"data"),*fmt=item(out,"format");
  if(!raw||raw->format!=MPV_FORMAT_BYTE_ARRAY||!fmt||fmt->format!=MPV_FORMAT_STRING)return nil;
  if(strcmp(fmt->u.string,"bgr0")&&strcmp(fmt->u.string,"bgra"))return nil;
  if(w<=0||h<=0||w>16384||h>16384||step<w*4||step>131072||(size_t)step*h>raw->u.ba->size)return nil;
  uint8_t *b=raw->u.ba->data;
  double sum=0,squares=0,N=0,good=0;
  for(int y=h/10;y<h-h/10;y+=MAX(1,h/50)) for(int x=w/12;x<w-w/12;x+=MAX(1,w/75)){
    uint8_t *p=b+y*step+4*x;
    double v=p[0]*.0722+p[1]*.7152+p[2]*.2126;
    sum+=v;squares+=v*v;N++;if(v>22&&v<242)good++;
  }
  double avg=sum/N;
  *score=sqrt(fmax(0,squares/N-avg*avg))*.65+good/N*44-fabs(avg-118)*.15;
  if(sample){
    if(avg<9||avg>246||squares/N-avg*avg<9)return nil;
    for(int j=0;j<8;j++)for(int i=0;i<12;i++){
      uint8_t *p=b+((2*j+1)*h/16)*step+4*((2*i+1)*w/24);
      sample[12*j+i]=(uint8_t)((p[0]+2*p[1]+p[2])/4);
    }
  }
  CGColorSpaceRef cs=CGColorSpaceCreateDeviceRGB();
  CGDataProviderRef provider=CGDataProviderCreateWithData(NULL,b,raw->u.ba->size,NULL);
  CGImageRef src=CGImageCreate(w,h,8,32,step,cs,kCGBitmapByteOrder32Little|kCGImageAlphaNoneSkipFirst,provider,NULL,false,kCGRenderingIntentDefault);
  CGDataProviderRelease(provider);
  if(!src){CGColorSpaceRelease(cs);return nil;}
  double ratio=fmin(1.,1200./MAX(w,h));int W=MAX(1,round(w*ratio)),H=MAX(1,round(h*ratio));
  CGContextRef ctx=CGBitmapContextCreate(NULL,W,H,8,W*4,cs,(CGBitmapInfo)kCGImageAlphaNoneSkipLast);
  CGColorSpaceRelease(cs);
  if(!ctx){CGImageRelease(src);return nil;}
  CGContextSetInterpolationQuality(ctx,kCGInterpolationHigh);
  CGContextDrawImage(ctx,CGRectMake(0,0,W,H),src);
  CGImageRef dst=CGBitmapContextCreateImage(ctx);CGContextRelease(ctx);CGImageRelease(src);
  NSMutableData *data=[NSMutableData data];
  CGImageDestinationRef dest=CGImageDestinationCreateWithData((__bridge CFMutableDataRef)data,CFSTR("public.jpeg"),1,NULL);
  NSDictionary *options=@{(__bridge NSString*)kCGImageDestinationLossyCompressionQuality:@0.82};
  CGImageDestinationAddImage(dest,dst,(__bridge CFDictionaryRef)options);
  bool ok=CGImageDestinationFinalize(dest);CFRelease(dest);CGImageRelease(dst);
  return ok?data:nil;
}
static int seekGallery(mpv_handle *m,double position,BOOL exact,BOOL percent){
  char value[48];
  snprintf(value,sizeof(value),"%.8f",position);
  const char *flag=percent?"absolute-percent+keyframes":exact?"absolute+exact":"absolute+keyframes";
  const char *seek[]={"seek",value,flag,NULL};
  return mpv_command(m,seek)>=0&&waitFrame(m,exact?12:4);
}
// One decode session for the six interior cuts of seven equal intervals.
static int galleryFrames(mpv_handle *m,NSString *target){
  if(!waitFrame(m,4))return 8;
  double duration=0;
  BOOL timed=mpv_get_property(m,"duration",MPV_FORMAT_DOUBLE,&duration)>=0&&isfinite(duration)&&duration>0;
  uint8_t seen[6][96];
  int count=0;
  const int offsets[]={0,1,-1};
  NSString *prefix=[target substringToIndex:target.length-5];
  for(int slot=0;slot<6;slot++)@autoreleasepool{
    NSData *best=nil;
    double high=-100,selected=0;
    const double cut=(timed?duration:100.)*(slot+1)/7.;
    uint8_t chosen[96];
    for(int pass=0;pass<3;pass++){
      const double pos=cut+offsets[pass]*(timed?fmin(4.,duration/70.):1.);
      BOOL precise=timed&&(duration<180||pass);
      if((slot||pass||precise)&&!seekGallery(m,pos,precise,!timed))break;
      double actual=0;
      BOOL known=mpv_get_property(m,"time-pos",MPV_FORMAT_DOUBLE,&actual)>=0&&isfinite(actual);
      // A keyframe seek rounds down. Probe slightly ahead for the nearer
      // keyframe before paying to decode a long 4K GOP from its beginning.
      double tolerance=fmin(5.,duration/140.);
      if(timed&&!precise&&known&&actual<pos-tolerance){
        if(!seekGallery(m,pos+tolerance,NO,NO))break;
        known=mpv_get_property(m,"time-pos",MPV_FORMAT_DOUBLE,&actual)>=0&&isfinite(actual);
      }
      if(timed&&!precise&&(!known||fabs(actual-pos)>tolerance+.05)){
        if(!seekGallery(m,pos,YES,NO))break;
        known=mpv_get_property(m,"time-pos",MPV_FORMAT_DOUBLE,&actual)>=0&&isfinite(actual);
      }
      const char *cmd[]={"screenshot-raw","video",NULL};
      mpv_node out={0};
      if(mpv_command_ret(m,cmd,&out)<0)continue;
      double score=-100;
      uint8_t sample[96];
      NSData *data=jpeg(&out,&score,sample);
      mpv_free_node_contents(&out);
      if(!data||score<3)continue;
      int nearest=255;
      for(int i=0;i<count;i++){
        int diff=0;
        for(int p=0;p<96;p++)diff+=abs((int)seen[i][p]-sample[p]);
        nearest=MIN(nearest,diff/96);
      }
      if(nearest<2)continue;
      if(nearest<8)score-=25;
      if(score>high){best=data;high=score;selected=known?actual:-1;memcpy(chosen,sample,96);}
      if(nearest>=8&&high>=15)break;
    }
    if(!best)continue;
    memcpy(seen[count++],chosen,96);
    NSString *path=[prefix stringByAppendingFormat:@"%d.jpg",slot];
    if([best writeToFile:path options:NSDataWritingWithoutOverwriting error:NULL])
      printf("cut %d %.6f %.6f\n",slot+1,cut,selected);
  }
  return count?0:8;
}
int main(int argc,char **argv){@autoreleasepool {
  if((argc!=3&&argc!=4)||argv[1][0]!='/'||argv[2][0]!='/')return 2;
  struct stat st;if(lstat(argv[1],&st)||!S_ISREG(st.st_mode)||!st.st_size||!st.st_blocks)return 3;
#ifdef SF_DATALESS
  if(st.st_flags & SF_DATALESS)return 3;
#endif
  NSString *target=[NSString stringWithUTF8String:argv[2]];
  if(![target.lastPathComponent hasPrefix:@"cinema-frame-"]||![target.pathExtension isEqualToString:@"jpg"])return 4;
  BOOL gallery=argc==4&&!strcmp(argv[3],"gallery");
  if(gallery&&(![target.lastPathComponent hasPrefix:@"cinema-frame-gallery-"]||![target hasSuffix:@"-0.jpg"]))return 4;
  BOOL resume=(argc==4&&!gallery);
  double requested=0;
  if(resume){
    char *end=NULL;
    requested=strtod(argv[3],&end);
    if(!end||*end||!isfinite(requested)||requested<1||requested>172800||
       ![target.lastPathComponent hasPrefix:@"cinema-frame-watch-"])return 4;
  }
  umask(0077);setpriority(PRIO_PROCESS,0,12);alarm(gallery?35:20);
  mpv_handle *m=mpv_create();if(!m)return 5;
  const char *opts[][2]={{"config","no"},{"terminal","no"},{"input-default-bindings","no"},{"load-scripts","no"},{"ytdl","no"},{"vo","null"},{"audio","no"},{"sub","no"},{"sub-auto","no"},{"audio-file-auto","no"},{"autoload-files","no"},{"osc","no"},{"osd-level","0"},{"access-references","no"},{"load-unsafe-playlists","no"},{"demuxer-lavf-o","protocol_whitelist=file"},{"resume-playback","no"},{"save-position-on-quit","no"},{"pause","yes"},{"hwdec","no"},{"vd-lavc-threads","2"},{"demuxer-max-bytes","8MiB"},{"cache","no"},{"hr-seek","no"},{"start","18%"}};
  for(unsigned i=0;i<sizeof(opts)/sizeof(opts[0]);i++)mpv_set_option_string(m,opts[i][0],opts[i][1]);
  if(gallery){
    if(mpv_set_option_string(m,"start","14.285714%")<0)return 6;
    mpv_set_option_string(m,"vd-lavc-threads","4");
  }
  if(resume){
    // Long GOPs in 4K video can take several seconds to decode precisely.
    mpv_set_option_string(m,"vd-lavc-threads","4");
    if(mpv_set_option_string(m,"hr-seek","yes")<0||
       mpv_set_option_string(m,"start",argv[3])<0)return 6;
  }
  if(mpv_initialize(m)<0)return 6;
  const char *load[]={"loadfile",argv[1],"replace",NULL};
  if(mpv_command(m,load)<0)return 7;
  if(gallery){
    int result=galleryFrames(m,target);
    mpv_terminate_destroy(m);
    return result;
  }
  NSData *best=nil;double high=-100;
  const char *times[]={"18","43","66","4"};
  for(int i=0;i<(resume?1:4);i++){
    if(i){const char *seek[]={"seek",times[i],"absolute-percent+keyframes",NULL};if(mpv_command(m,seek)<0)break;}
    if(!waitFrame(m,resume?16:4))break;
    if(resume){
      double actual=0;
      if(mpv_get_property(m,"time-pos",MPV_FORMAT_DOUBLE,&actual)<0||!isfinite(actual)||fabs(actual-requested)>.15)break;
      printf("frame %.6f ",actual);
    }
    const char *shot[]={"screenshot-raw","video",NULL};mpv_node node={0};
    int r=mpv_command_ret(m,shot,&node);if(r<0){fprintf(stderr,"capture: %s\n",mpv_error_string(r));break;}
    double s=-100;NSData *image=jpeg(&node,&s,NULL);mpv_free_node_contents(&node);
    if(image&&s>high){best=image;high=s;}
    if(high>55)break;
  }
  mpv_terminate_destroy(m);
  if(!best||(!resume&&high<3))return 8;
  if(![best writeToFile:target options:NSDataWritingWithoutOverwriting error:NULL])return 9;
  printf("%lu\n",(unsigned long)best.length);
  return 0;
}}
